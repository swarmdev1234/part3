import type { MonitoringEvent, MonitoringEventType } from '../events/events.types.js';
import {
  ACTIVE_HEARTBEAT_STATUSES,
  TERMINAL_AGENT_STATUSES,
  type AgentHealthStatus,
  type AgentLifecycleStatus,
  type AgentTimelineEntry,
} from './agents.types.js';
import type { AgentSessionDoc, AgentEventDoc } from '../../infrastructure/mongodb/models.js';

const STATUS_RANK: Record<AgentLifecycleStatus, number> = {
  CREATED: 1,
  QUEUED: 2,
  PROVISIONING: 3,
  STARTING: 4,
  RUNNING: 5,
  COMPLETED: 100,
  FAILED: 100,
  CANCELLED: 100,
  TIMED_OUT: 100,
};

const EVENT_TO_STATUS: Partial<Record<MonitoringEventType, AgentLifecycleStatus>> = {
  AGENT_CREATED: 'CREATED',
  AGENT_QUEUED: 'QUEUED',
  AGENT_PROVISIONING: 'PROVISIONING',
  AGENT_STARTING: 'STARTING',
  AGENT_STARTED: 'RUNNING',
  CONTAINER_STARTED: 'RUNNING',
  AGENT_COMPLETED: 'COMPLETED',
  AGENT_FAILED: 'FAILED',
  AGENT_CANCELLED: 'CANCELLED',
  AGENT_TIMED_OUT: 'TIMED_OUT',
  CREDENTIAL_RETRIEVAL_FAILED: 'FAILED',
  JOB_CREATION_FAILED: 'FAILED',
  IMAGE_PULL_FAILED: 'FAILED',
  POD_SCHEDULE_FAILED: 'FAILED',
  REPOSITORY_CLONE_FAILED: 'FAILED',
};

export function mapEventToLifecycleStatus(
  eventType: MonitoringEventType
): AgentLifecycleStatus | null {
  return EVENT_TO_STATUS[eventType] ?? null;
}

export function isTerminalStatus(status: AgentLifecycleStatus): boolean {
  return TERMINAL_AGENT_STATUSES.has(status);
}

/**
 * Determines whether a lifecycle transition from `current` to `candidate` is valid
 * without regressing state or overwriting a terminal status.
 */
export function canTransitionStatus(
  current: AgentLifecycleStatus | undefined,
  candidate: AgentLifecycleStatus
): boolean {
  if (!current) return true;
  if (current === candidate) return true;
  if (TERMINAL_AGENT_STATUSES.has(current)) return false;
  if (TERMINAL_AGENT_STATUSES.has(candidate)) return true;
  return STATUS_RANK[candidate] > STATUS_RANK[current];
}

export function evaluateAgentHealth(
  session: Pick<
    AgentSessionDoc,
    'agentId' | 'currentStatus' | 'lastHeartbeatAt' | 'lastProgressAt' | 'startedAt' | 'updatedAt'
  >,
  heartbeatTimeoutSeconds: number,
  now: Date = new Date()
): AgentHealthStatus {
  const terminal = isTerminalStatus(session.currentStatus);
  const referenceTimestamp = session.lastHeartbeatAt ?? session.startedAt ?? null;
  const secondsSinceLastHeartbeat = referenceTimestamp
    ? Math.max(0, Math.floor((now.getTime() - new Date(referenceTimestamp).getTime()) / 1000))
    : null;

  const monitorsHeartbeat = ACTIVE_HEARTBEAT_STATUSES.has(session.currentStatus);
  const isStale =
    !terminal &&
    monitorsHeartbeat &&
    secondsSinceLastHeartbeat !== null &&
    secondsSinceLastHeartbeat > heartbeatTimeoutSeconds;

  let healthState: AgentHealthStatus['healthState'] = 'pending';
  if (session.currentStatus === 'COMPLETED') {
    healthState = 'completed';
  } else if (terminal) {
    healthState = 'failed';
  } else if (isStale) {
    healthState = 'stale';
  } else if (monitorsHeartbeat) {
    healthState = 'healthy';
  }

  return {
    agentId: session.agentId,
    currentStatus: session.currentStatus,
    isTerminal: terminal,
    isStale,
    healthState,
    lastHeartbeatAt: session.lastHeartbeatAt ?? null,
    secondsSinceLastHeartbeat,
    heartbeatTimeoutSeconds,
    lastProgressAt: session.lastProgressAt ?? null,
    updatedAt: session.updatedAt,
  };
}

const TIMELINE_TITLES: Partial<Record<MonitoringEventType, string>> = {
  AGENT_CREATED: 'Agent Created',
  AGENT_QUEUED: 'Execution Queued',
  AGENT_PROVISIONING: 'Provisioning Environment',
  AGENT_STARTING: 'Starting Worker',
  AGENT_STARTED: 'Agent Running',
  CONTAINER_STARTED: 'Worker Container Started',
  REPOSITORY_CLONED: 'Repository Cloned',
  BRANCH_CREATED: 'Branch Created',
  DEPENDENCIES_INSTALLED: 'Dependencies Installed',
  AGENT_PROGRESS: 'Progress Update',
  CODE_CHANGES_COMMITTED: 'Code Changes Committed',
  COMMIT_CREATED: 'Commit Created',
  TESTS_STARTED: 'Tests Started',
  TESTS_COMPLETED: 'Tests Completed',
  PULL_REQUEST_CREATED: 'Pull Request Created',
  PULL_REQUEST_UPDATED: 'Pull Request Updated',
  AGENT_COMPLETED: 'Execution Completed',
  AGENT_FAILED: 'Execution Failed',
  AGENT_CANCELLED: 'Execution Cancelled',
  AGENT_TIMED_OUT: 'Execution Timed Out',
  AGENT_ERROR: 'Agent Error',
  AGENT_WARNING: 'Agent Warning',
};

export function toTimelineEntry(doc: AgentEventDoc): AgentTimelineEntry {
  return {
    eventId: doc.eventId,
    eventType: doc.eventType,
    title:
      TIMELINE_TITLES[doc.eventType] ??
      doc.eventType
        .toLowerCase()
        .split('_')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' '),
    message: doc.message,
    source: doc.source,
    severity: doc.severity,
    timestamp: doc.eventTimestamp,
    metadata: doc.metadata,
  };
}

export function extractPullRequestUrl(event: MonitoringEvent): string | undefined {
  const meta = event.metadata;
  if (typeof meta.pullRequestUrl === 'string') return meta.pullRequestUrl;
  const prObj = meta.pullRequest as { url?: unknown } | undefined;
  if (prObj && typeof prObj.url === 'string') return prObj.url;
  return undefined;
}

export function extractPullRequestNumber(event: MonitoringEvent): number | undefined {
  const meta = event.metadata;
  if (typeof meta.pullRequestNumber === 'number' && meta.pullRequestNumber > 0) {
    return meta.pullRequestNumber;
  }
  const prObj = meta.pullRequest as { number?: unknown } | undefined;
  if (prObj && typeof prObj.number === 'number' && prObj.number > 0) {
    return prObj.number;
  }
  return undefined;
}

export function extractBranchName(event: MonitoringEvent): string | undefined {
  const meta = event.metadata;
  if (typeof meta.branchName === 'string' && meta.branchName) return meta.branchName;
  if (typeof meta.targetBranch === 'string' && meta.targetBranch) return meta.targetBranch;
  return undefined;
}

export function extractCommitSha(event: MonitoringEvent): string | undefined {
  const meta = event.metadata;
  if (typeof meta.commitSha === 'string' && meta.commitSha) return meta.commitSha;
  return undefined;
}

export function extractFailureSummary(event: MonitoringEvent): string | undefined {
  const meta = event.metadata;
  if (typeof meta.error === 'string' && meta.error) return meta.error;
  if (typeof meta.reason === 'string' && meta.reason) return meta.reason;
  if (
    event.eventType === 'AGENT_FAILED' ||
    event.eventType === 'AGENT_TIMED_OUT' ||
    event.eventType === 'AGENT_ERROR' ||
    event.eventType === 'CREDENTIAL_RETRIEVAL_FAILED' ||
    event.eventType === 'JOB_CREATION_FAILED' ||
    event.eventType === 'IMAGE_PULL_FAILED' ||
    event.eventType === 'POD_SCHEDULE_FAILED' ||
    event.eventType === 'REPOSITORY_CLONE_FAILED'
  ) {
    return event.message;
  }
  return undefined;
}
