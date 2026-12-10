import { env } from '../../config/env.js';
import type { AgentSessionDoc } from '../../infrastructure/mongodb/models.js';
import { logger } from '../../shared/logger/logger.js';
import { aolLogTailer } from '../logs/aol-log-tailer.js';
import { agentsRepository } from '../agents/agents.repository.js';
import {
  extractBranchName,
  extractCommitSha,
  extractFailureSummary,
  extractPullRequestNumber,
  extractPullRequestUrl,
  isTerminalStatus,
  mapEventToLifecycleStatus,
} from '../agents/agents.state.js';
import type { AgentLifecycleStatus } from '../agents/agents.types.js';
import { realtimePublisher } from '../realtime/realtime.publisher.js';
import { normalizeMonitoringEvent } from './events.schema.js';
import type { MonitoringEvent } from './events.types.js';

export interface QueuedEventJobPayload {
  event: MonitoringEvent;
  ingestedAt: string;
}

export interface ProcessEventResult {
  eventId: string;
  agentId: string;
  deduplicated: boolean;
  currentStatus?: string;
}

const CORE_NON_TERMINAL_PATH: AgentLifecycleStatus[] = [
  'QUEUED',
  'PROVISIONING',
  'STARTING',
  'RUNNING',
];

const METADATA_CARRYING_EVENTS = new Set<MonitoringEvent['eventType']>([
  'CODE_CHANGES_COMMITTED',
  'PULL_REQUEST_CREATED',
  'PULL_REQUEST_UPDATED',
]);

export function computeCoreTransitionSteps(
  lastSynced: AgentLifecycleStatus | undefined,
  targetStatus: AgentLifecycleStatus
): AgentLifecycleStatus[] {
  // swarmdev-core creates executions in QUEUED and rejects QUEUED -> CREATED
  if (targetStatus === 'CREATED') {
    return [];
  }

  if (lastSynced && isTerminalStatus(lastSynced)) {
    return [];
  }

  const currentCoreStatus: AgentLifecycleStatus = lastSynced ?? 'QUEUED';
  if (currentCoreStatus === targetStatus) {
    return [targetStatus];
  }

  if (isTerminalStatus(targetStatus)) {
    if (targetStatus === 'COMPLETED') {
      // swarmdev-core only allows RUNNING -> COMPLETED, so bridge any missing non-terminal steps
      const currentIdx = CORE_NON_TERMINAL_PATH.indexOf(currentCoreStatus);
      const bridgeSteps =
        currentIdx === -1 ? [] : CORE_NON_TERMINAL_PATH.slice(currentIdx + 1);
      return [...bridgeSteps, 'COMPLETED'];
    }
    // Core allows FAILED/CANCELLED from QUEUED..RUNNING, and TIMED_OUT from PROVISIONING..RUNNING
    if (targetStatus === 'TIMED_OUT' && currentCoreStatus === 'QUEUED') {
      return ['PROVISIONING', 'TIMED_OUT'];
    }
    return [targetStatus];
  }

  const currentIdx = CORE_NON_TERMINAL_PATH.indexOf(currentCoreStatus);
  const targetIdx = CORE_NON_TERMINAL_PATH.indexOf(targetStatus);
  if (currentIdx === -1 || targetIdx === -1) {
    return [];
  }
  if (targetIdx <= currentIdx) {
    // Never regress Core state backwards
    return [];
  }

  return CORE_NON_TERMINAL_PATH.slice(currentIdx + 1, targetIdx + 1);
}

export class EventsProcessor {
  private agentLocks = new Map<string, Promise<void>>();

  private async withAgentLock<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.agentLocks.get(agentId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.agentLocks.set(agentId, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.agentLocks.get(agentId) === chained) {
        this.agentLocks.delete(agentId);
      }
    }
  }

  public async process(jobPayload: QueuedEventJobPayload): Promise<ProcessEventResult> {
    const event = normalizeMonitoringEvent(jobPayload.event);
    const ingestedAt = jobPayload.ingestedAt || new Date().toISOString();

    return this.withAgentLock(event.agentId, async () => {
      const { inserted, doc } = await agentsRepository.insertEventIfNew(event, ingestedAt);
      if (!inserted) {
        logger.debug(
          { eventId: event.eventId, agentId: event.agentId },
          'Duplicate event detected during processing; skipping state mutation'
        );
        return {
          eventId: event.eventId,
          agentId: event.agentId,
          deduplicated: true,
        };
      }

      const session = await agentsRepository.applyEventToSession(event);

      await realtimePublisher.publishProcessedEvent({
        event: doc,
        session,
      });

      if (
        env.AOL_LOG_STREAM_ENABLED &&
        event.source === 'aol' &&
        (event.executionId || session.executionId)
      ) {
        aolLogTailer.trackExecution({
          executionId: (event.executionId ?? session.executionId)!,
          agentId: event.agentId,
          correlationId: event.correlationId ?? session.correlationId,
          projectId: event.projectId ?? session.projectId,
          repositoryId: event.repositoryId ?? session.repositoryId,
          installationId: event.installationId ?? session.installationId,
          userId: event.userId ?? session.userId,
          taskId: event.taskId ?? session.taskId,
          isTerminal: isTerminalStatus(session.currentStatus),
        });
      }

      if (env.CORE_STATUS_SYNC_ENABLED) {
        await this.syncStatusToCoreBackend(event, session);
      }

      logger.debug(
        {
          eventId: event.eventId,
          agentId: event.agentId,
          eventType: event.eventType,
          currentStatus: session.currentStatus,
        },
        'Processed monitoring event'
      );

      return {
        eventId: event.eventId,
        agentId: event.agentId,
        deduplicated: false,
        currentStatus: session.currentStatus,
      };
    });
  }

  private async syncStatusToCoreBackend(
    event: MonitoringEvent,
    session: AgentSessionDoc
  ): Promise<void> {
    const executionId = event.executionId ?? session.executionId;
    const correlationId = event.correlationId ?? session.correlationId;
    if (!executionId || !correlationId) {
      return;
    }

    let targetStatus = mapEventToLifecycleStatus(event.eventType);
    if (!targetStatus && METADATA_CARRYING_EVENTS.has(event.eventType)) {
      targetStatus = session.currentStatus;
    }
    if (!targetStatus) {
      return;
    }

    const steps = computeCoreTransitionSteps(session.coreSyncedStatus, targetStatus);
    if (steps.length === 0) {
      return;
    }

    const endpoint = `${env.CORE_BACKEND_URL.replace(/\/+$/, '')}/internal/v1/agent-events/status`;
    const pullRequestUrl = extractPullRequestUrl(event) ?? session.pullRequestUrl;
    const pullRequestNumber = extractPullRequestNumber(event) ?? session.pullRequestNumber;
    const branchName = extractBranchName(event) ?? session.branchName;
    const commitSha = extractCommitSha(event) ?? session.commitSha;
    const failureReason = extractFailureSummary(event) ?? session.failureSummary;

    for (let i = 0; i < steps.length; i++) {
      const stepStatus = steps[i];
      const isFinalStep = i === steps.length - 1;
      const body = {
        eventId: isFinalStep ? event.eventId : `${event.eventId}_step_${stepStatus.toLowerCase()}`,
        agentId: event.agentId,
        executionId,
        correlationId,
        status: stepStatus,
        timestamp: event.timestamp,
        ...(pullRequestUrl ? { pullRequestUrl } : {}),
        ...(pullRequestNumber ? { pullRequestNumber } : {}),
        ...(branchName ? { branchName } : {}),
        ...(commitSha ? { commitSha } : {}),
        ...(isFinalStep && failureReason ? { failureReason } : {}),
        metadata: event.metadata,
      };

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Service-Token': env.CORE_MONITORING_SERVICE_TOKEN,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(3000),
        });

        if (res.ok) {
          await agentsRepository.markCoreSyncedStatus(event.agentId, stepStatus);
          continue;
        }

        const errText = await res.text().catch(() => '');
        // If Core was already ahead (e.g. from a prior run before Monitoring restarted), continue bridging
        if (res.status === 400 && errText.includes('INVALID_STATE_TRANSITION') && !isFinalStep) {
          logger.debug(
            { stepStatus, executionId },
            'Core state already past intermediate step; continuing transition chain'
          );
          continue;
        }

        logger.warn(
          { status: res.status, stepStatus, eventId: event.eventId, executionId, errText },
          'Core Backend status sync returned non-2xx status'
        );
        break;
      } catch (err) {
        logger.warn(
          {
            error: err instanceof Error ? err.message : String(err),
            stepStatus,
            eventId: event.eventId,
            executionId,
          },
          'Failed to forward status update to Core Backend'
        );
        break;
      }
    }
  }
}

export const eventsProcessor = new EventsProcessor();
