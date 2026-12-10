import type { Filter } from 'mongodb';
import {
  getAgentEventsCollection,
  getAgentSessionsCollection,
  getDeadLetterEventsCollection,
} from '../../infrastructure/mongodb/connection.js';
import type {
  AgentEventDoc,
  AgentSessionDoc,
  DeadLetterEventDoc,
} from '../../infrastructure/mongodb/models.js';
import type { MonitoringEvent } from '../events/events.types.js';
import {
  ACTIVE_HEARTBEAT_STATUSES,
  type AgentListFilters,
} from './agents.types.js';
import {
  canTransitionStatus,
  extractBranchName,
  extractCommitSha,
  extractFailureSummary,
  extractPullRequestNumber,
  extractPullRequestUrl,
  isTerminalStatus,
  mapEventToLifecycleStatus,
} from './agents.state.js';

export interface PaginatedResult<T> {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

export class AgentsRepository {
  /**
   * Inserts an immutable raw event document idempotently using unique `eventId`.
   * Returns `{ inserted: false }` if the event was already persisted.
   */
  public async insertEventIfNew(
    event: MonitoringEvent,
    ingestedAt: string
  ): Promise<{ inserted: boolean; doc: AgentEventDoc }> {
    const events = getAgentEventsCollection();
    const processedAt = new Date().toISOString();

    const doc: AgentEventDoc = {
      eventId: event.eventId,
      schemaVersion: event.schemaVersion,
      agentId: event.agentId,
      ...(event.executionId ? { executionId: event.executionId } : {}),
      ...(event.correlationId ? { correlationId: event.correlationId } : {}),
      ...(event.projectId ? { projectId: event.projectId } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      ...(event.repositoryId ? { repositoryId: event.repositoryId } : {}),
      ...(event.installationId !== undefined ? { installationId: event.installationId } : {}),
      ...(event.userId ? { userId: event.userId } : {}),
      eventType: event.eventType,
      source: event.source,
      severity: event.severity,
      message: event.message,
      metadata: event.metadata,
      eventTimestamp: event.timestamp,
      ingestedAt,
      processedAt,
    };

    try {
      const res = await events.insertOne(doc);
      return { inserted: true, doc: { ...doc, _id: res.insertedId } };
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        const existing = await events.findOne({ eventId: event.eventId });
        return { inserted: false, doc: existing ?? doc };
      }
      throw err;
    }
  }

  /**
   * Updates derived `agent_sessions` summary safely even if events arrive out of order.
   */
  public async applyEventToSession(event: MonitoringEvent): Promise<AgentSessionDoc> {
    const sessions = getAgentSessionsCollection();
    const now = new Date().toISOString();
    const existing = await sessions.findOne({ agentId: event.agentId });

    const candidateStatus = mapEventToLifecycleStatus(event.eventType);
    const prUrl = extractPullRequestUrl(event);
    const prNumber = extractPullRequestNumber(event);
    const branchName = extractBranchName(event);
    const commitSha = extractCommitSha(event);
    const failureSummary = extractFailureSummary(event);
    const eventTimeMs = new Date(event.timestamp).getTime();

    if (!existing) {
      const initialStatus = candidateStatus ?? 'CREATED';
      const initialProgress =
        initialStatus === 'COMPLETED'
          ? 100
          : typeof event.metadata.progress === 'number'
            ? event.metadata.progress
            : 0;

      const created: AgentSessionDoc = {
        agentId: event.agentId,
        ...(event.executionId ? { executionId: event.executionId } : {}),
        ...(event.correlationId ? { correlationId: event.correlationId } : {}),
        ...(event.projectId ? { projectId: event.projectId } : {}),
        ...(event.taskId ? { taskId: event.taskId } : {}),
        ...(event.repositoryId ? { repositoryId: event.repositoryId } : {}),
        ...(event.installationId !== undefined ? { installationId: event.installationId } : {}),
        ...(event.userId ? { userId: event.userId } : {}),
        currentStatus: initialStatus,
        ...(event.eventType === 'AGENT_STARTED' || initialStatus === 'RUNNING'
          ? { startedAt: event.timestamp }
          : {}),
        ...(isTerminalStatus(initialStatus) ? { completedAt: event.timestamp } : {}),
        ...(event.eventType === 'AGENT_HEARTBEAT' ? { lastHeartbeatAt: event.timestamp } : {}),
        ...(event.eventType === 'AGENT_PROGRESS' ? { lastProgressAt: event.timestamp } : {}),
        progress: initialProgress,
        latestMessage: event.message,
        latestSeverity: event.severity,
        latestEventTimestamp: event.timestamp,
        ...(prUrl ? { pullRequestUrl: prUrl } : {}),
        ...(prNumber ? { pullRequestNumber: prNumber } : {}),
        ...(branchName ? { branchName } : {}),
        ...(commitSha ? { commitSha } : {}),
        ...(failureSummary ? { failureSummary } : {}),
        eventCount: 1,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await sessions.insertOne(created);
        return created;
      } catch (err) {
        if (!isMongoDuplicateKeyError(err)) throw err;
        // Concurrent first insert won race; fall through to update existing
        const raced = await sessions.findOne({ agentId: event.agentId });
        if (!raced) throw err;
        return this.updateExistingSession(raced, event, eventTimeMs, now);
      }
    }

    return this.updateExistingSession(existing, event, eventTimeMs, now);
  }

  private async updateExistingSession(
    existing: AgentSessionDoc,
    event: MonitoringEvent,
    eventTimeMs: number,
    now: string
  ): Promise<AgentSessionDoc> {
    const sessions = getAgentSessionsCollection();
    const candidateStatus = mapEventToLifecycleStatus(event.eventType);
    const prUrl = extractPullRequestUrl(event);
    const prNumber = extractPullRequestNumber(event);
    const branchName = extractBranchName(event);
    const commitSha = extractCommitSha(event);
    const failureSummary = extractFailureSummary(event);

    const setFields: Partial<AgentSessionDoc> = {
      updatedAt: now,
    };

    if (!existing.executionId && event.executionId) setFields.executionId = event.executionId;
    if (!existing.correlationId && event.correlationId) setFields.correlationId = event.correlationId;
    if (!existing.projectId && event.projectId) setFields.projectId = event.projectId;
    if (!existing.taskId && event.taskId) setFields.taskId = event.taskId;
    if (!existing.repositoryId && event.repositoryId) setFields.repositoryId = event.repositoryId;
    if (existing.installationId === undefined && event.installationId !== undefined) {
      setFields.installationId = event.installationId;
    }
    if (!existing.userId && event.userId) setFields.userId = event.userId;

    if (candidateStatus && canTransitionStatus(existing.currentStatus, candidateStatus)) {
      setFields.currentStatus = candidateStatus;
      if (isTerminalStatus(candidateStatus) && !existing.completedAt) {
        setFields.completedAt = event.timestamp;
      }
      if (candidateStatus === 'COMPLETED') {
        setFields.progress = 100;
      }
    }

    if (
      (event.eventType === 'AGENT_STARTED' || event.eventType === 'CONTAINER_STARTED') &&
      (!existing.startedAt || eventTimeMs < new Date(existing.startedAt).getTime())
    ) {
      setFields.startedAt = event.timestamp;
    }

    if (
      event.eventType === 'AGENT_HEARTBEAT' &&
      (!existing.lastHeartbeatAt || eventTimeMs >= new Date(existing.lastHeartbeatAt).getTime())
    ) {
      setFields.lastHeartbeatAt = event.timestamp;
    }

    if (event.eventType === 'AGENT_PROGRESS') {
      if (!existing.lastProgressAt || eventTimeMs >= new Date(existing.lastProgressAt).getTime()) {
        setFields.lastProgressAt = event.timestamp;
        if (typeof event.metadata.progress === 'number' && existing.currentStatus !== 'COMPLETED') {
          setFields.progress = event.metadata.progress;
        }
      }
    }

    const existingLatestMs = existing.latestEventTimestamp
      ? new Date(existing.latestEventTimestamp).getTime()
      : 0;
    if (eventTimeMs >= existingLatestMs) {
      setFields.latestMessage = event.message;
      setFields.latestSeverity = event.severity;
      setFields.latestEventTimestamp = event.timestamp;
    }

    if (prUrl) {
      setFields.pullRequestUrl = prUrl;
    }
    if (prNumber) {
      setFields.pullRequestNumber = prNumber;
    }
    if (branchName) {
      setFields.branchName = branchName;
    }
    if (commitSha) {
      setFields.commitSha = commitSha;
    }
    if (failureSummary && (!existing.failureSummary || candidateStatus === 'FAILED')) {
      setFields.failureSummary = failureSummary;
    }

    const updated = await sessions.findOneAndUpdate(
      { agentId: event.agentId },
      { $set: setFields, $inc: { eventCount: 1 } },
      { returnDocument: 'after' }
    );

    return updated ?? { ...existing, ...setFields, eventCount: existing.eventCount + 1 };
  }

  public async findSessionByAgentId(agentId: string): Promise<AgentSessionDoc | null> {
    return getAgentSessionsCollection().findOne({ agentId });
  }

  public async listSessions(filters: AgentListFilters): Promise<PaginatedResult<AgentSessionDoc>> {
    const sessions = getAgentSessionsCollection();
    const query: Filter<AgentSessionDoc> = {};

    if (filters.status) query.currentStatus = filters.status;
    if (filters.repositoryId) query.repositoryId = filters.repositoryId;
    if (filters.taskId) query.taskId = filters.taskId;
    if (filters.projectId) query.projectId = filters.projectId;
    if (filters.userId) query.userId = filters.userId;

    if (filters.from || filters.to) {
      query.updatedAt = {};
      if (filters.from) query.updatedAt.$gte = new Date(filters.from).toISOString();
      if (filters.to) query.updatedAt.$lte = new Date(filters.to).toISOString();
    }

    const skip = (filters.page - 1) * filters.limit;
    const [items, total] = await Promise.all([
      sessions.find(query).sort({ updatedAt: -1 }).skip(skip).limit(filters.limit).toArray(),
      sessions.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.limit)),
      },
    };
  }

  public async listEventsForAgent(
    agentId: string,
    opts: {
      page: number;
      limit: number;
      eventType?: string;
      severity?: string;
      after?: string;
    }
  ): Promise<PaginatedResult<AgentEventDoc>> {
    const events = getAgentEventsCollection();
    const query: Filter<AgentEventDoc> = { agentId };

    if (opts.eventType) query.eventType = opts.eventType as AgentEventDoc['eventType'];
    if (opts.severity) query.severity = opts.severity as AgentEventDoc['severity'];
    if (opts.after) query.eventTimestamp = { $gt: new Date(opts.after).toISOString() };

    const skip = (opts.page - 1) * opts.limit;
    const [items, total] = await Promise.all([
      events.find(query).sort({ eventTimestamp: 1, _id: 1 }).skip(skip).limit(opts.limit).toArray(),
      events.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: opts.page,
        limit: opts.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / opts.limit)),
      },
    };
  }

  public async listLogsForAgent(
    agentId: string,
    opts: {
      page: number;
      limit: number;
      severity?: string;
      stream?: string;
    }
  ): Promise<PaginatedResult<AgentEventDoc>> {
    const events = getAgentEventsCollection();
    const query: Filter<AgentEventDoc> = {
      agentId,
      eventType: {
        $in: [
          'AGENT_LOG',
          'AGENT_MESSAGE',
          'AGENT_PROGRESS',
          'AGENT_ERROR',
          'AGENT_WARNING',
          'COMMAND_EXECUTED',
          'TESTS_STARTED',
          'TESTS_COMPLETED',
        ],
      },
    };

    if (opts.severity) query.severity = opts.severity as AgentEventDoc['severity'];
    if (opts.stream) query['metadata.stream'] = opts.stream;

    const skip = (opts.page - 1) * opts.limit;
    const [items, total] = await Promise.all([
      events.find(query).sort({ eventTimestamp: 1, _id: 1 }).skip(skip).limit(opts.limit).toArray(),
      events.countDocuments(query),
    ]);

    return {
      items,
      pagination: {
        page: filtersOrDefault(opts.page),
        limit: opts.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filtersOrDefault(opts.limit))),
      },
    };
  }

  public async getAllEventsForTimeline(agentId: string): Promise<AgentEventDoc[]> {
    return getAgentEventsCollection()
      .find({ agentId })
      .sort({ eventTimestamp: 1, _id: 1 })
      .limit(1000)
      .toArray();
  }

  public async findOverdueActiveSessions(heartbeatTimeoutSeconds: number): Promise<AgentSessionDoc[]> {
    const cutoffIso = new Date(Date.now() - heartbeatTimeoutSeconds * 1000).toISOString();
    return getAgentSessionsCollection()
      .find({
        currentStatus: { $in: Array.from(ACTIVE_HEARTBEAT_STATUSES) },
        $or: [
          { lastHeartbeatAt: { $lt: cutoffIso } },
          { lastHeartbeatAt: { $exists: false }, startedAt: { $lt: cutoffIso } },
        ],
      })
      .toArray();
  }

  public async getOperationalMetrics(): Promise<{
    totalSessions: number;
    byStatus: Record<string, number>;
    totalEvents: number;
    deadLetterCount: number;
  }> {
    const sessions = getAgentSessionsCollection();
    const events = getAgentEventsCollection();
    const dlq = getDeadLetterEventsCollection();

    const [statusAgg, totalEvents, deadLetterCount] = await Promise.all([
      sessions.aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$currentStatus', count: { $sum: 1 } } },
      ]).toArray(),
      events.countDocuments(),
      dlq.countDocuments(),
    ]);

    const byStatus: Record<string, number> = {};
    let totalSessions = 0;
    for (const row of statusAgg) {
      byStatus[row._id] = row.count;
      totalSessions += row.count;
    }

    return { totalSessions, byStatus, totalEvents, deadLetterCount };
  }

  public async markCoreSyncedStatus(
    agentId: string,
    status: AgentSessionDoc['currentStatus']
  ): Promise<void> {
    await getAgentSessionsCollection().updateOne(
      { agentId },
      { $set: { coreSyncedStatus: status, updatedAt: new Date().toISOString() } }
    );
  }

  public async recordDeadLetter(entry: DeadLetterEventDoc): Promise<void> {
    await getDeadLetterEventsCollection().insertOne(entry);
  }
}

function filtersOrDefault(n: number): number {
  return n > 0 ? n : 1;
}

export const agentsRepository = new AgentsRepository();
