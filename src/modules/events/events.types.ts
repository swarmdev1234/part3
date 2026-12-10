export type EventSource = 'aol' | 'agent-worker';

export type EventSeverity = 'debug' | 'info' | 'warn' | 'error';

export type LifecycleEventType =
  | 'AGENT_CREATED'
  | 'AGENT_QUEUED'
  | 'AGENT_PROVISIONING'
  | 'AGENT_STARTING'
  | 'AGENT_STARTED'
  | 'AGENT_COMPLETED'
  | 'AGENT_FAILED'
  | 'AGENT_CANCELLED'
  | 'AGENT_TIMED_OUT';

export type ExecutionEventType =
  | 'AGENT_PROGRESS'
  | 'AGENT_MESSAGE'
  | 'AGENT_LOG'
  | 'AGENT_HEARTBEAT'
  | 'AGENT_ERROR'
  | 'AGENT_WARNING'
  | 'CONTAINER_STARTED'
  | 'DEPENDENCIES_INSTALLED'
  | 'COMMAND_EXECUTED'
  | 'TESTS_STARTED'
  | 'TESTS_COMPLETED';

export type GitHubEventType =
  | 'REPOSITORY_CLONED'
  | 'BRANCH_CREATED'
  | 'CODE_CHANGES_COMMITTED'
  | 'COMMIT_CREATED'
  | 'PULL_REQUEST_CREATED'
  | 'PULL_REQUEST_UPDATED';

export type InfraEventType =
  | 'IMAGE_PULL_FAILED'
  | 'POD_SCHEDULE_FAILED'
  | 'CREDENTIAL_RETRIEVAL_FAILED'
  | 'JOB_CREATION_FAILED'
  | 'REPOSITORY_CLONE_FAILED'
  | 'EXECUTION_TIMEOUT';

export type MonitoringEventType =
  | LifecycleEventType
  | ExecutionEventType
  | GitHubEventType
  | InfraEventType;

export interface BaseMonitoringEvent<
  TType extends MonitoringEventType = MonitoringEventType,
  TMeta extends Record<string, unknown> = Record<string, unknown>,
> {
  eventId: string;
  schemaVersion: 1;
  eventType: TType;
  agentId: string;
  executionId?: string;
  correlationId?: string;
  projectId?: string;
  taskId?: string;
  repositoryId?: string;
  installationId?: number;
  userId?: string;
  timestamp: string;
  source: EventSource;
  severity: EventSeverity;
  message: string;
  metadata: TMeta;
}

export type AgentCreatedEvent = BaseMonitoringEvent<
  'AGENT_CREATED',
  { commandId?: string; provider?: string; model?: string; [key: string]: unknown }
>;
export type AgentQueuedEvent = BaseMonitoringEvent<
  'AGENT_QUEUED',
  { queueName?: string; position?: number; [key: string]: unknown }
>;
export type AgentProvisioningEvent = BaseMonitoringEvent<
  'AGENT_PROVISIONING',
  { namespace?: string; jobName?: string; [key: string]: unknown }
>;
export type AgentStartingEvent = BaseMonitoringEvent<
  'AGENT_STARTING',
  { jobName?: string; image?: string; [key: string]: unknown }
>;
export type AgentStartedEvent = BaseMonitoringEvent<
  'AGENT_STARTED',
  { podName?: string; nodeName?: string; [key: string]: unknown }
>;
export type AgentCompletedEvent = BaseMonitoringEvent<
  'AGENT_COMPLETED',
  {
    summary?: string;
    pullRequestUrl?: string;
    pullRequestNumber?: number;
    branchName?: string;
    commitSha?: string;
    logsSummary?: string;
    durationMs?: number;
    [key: string]: unknown;
  }
>;
export type AgentFailedEvent = BaseMonitoringEvent<
  'AGENT_FAILED',
  {
    error?: string;
    reason?: string;
    failureCode?: string;
    exitCode?: number;
    logsSnippet?: string;
    [key: string]: unknown;
  }
>;
export type AgentCancelledEvent = BaseMonitoringEvent<
  'AGENT_CANCELLED',
  { reason?: string; requestedBy?: string; [key: string]: unknown }
>;
export type AgentTimedOutEvent = BaseMonitoringEvent<
  'AGENT_TIMED_OUT',
  { timeoutSeconds?: number; [key: string]: unknown }
>;

export type AgentProgressEvent = BaseMonitoringEvent<
  'AGENT_PROGRESS',
  { progress?: number; stage?: string; step?: string; [key: string]: unknown }
>;
export type AgentLogEvent = BaseMonitoringEvent<
  'AGENT_LOG',
  { stream?: 'stdout' | 'stderr'; line?: string; stage?: string; [key: string]: unknown }
>;
export type AgentMessageEvent = BaseMonitoringEvent<
  'AGENT_MESSAGE',
  { stage?: string; [key: string]: unknown }
>;
export type AgentHeartbeatEvent = BaseMonitoringEvent<
  'AGENT_HEARTBEAT',
  { uptimeSeconds?: number; uptimeMs?: number; memoryUsageMb?: number; [key: string]: unknown }
>;
export type AgentErrorEvent = BaseMonitoringEvent<
  'AGENT_ERROR',
  { error?: string; code?: string; stack?: string; recoverable?: boolean; [key: string]: unknown }
>;
export type AgentWarningEvent = BaseMonitoringEvent<
  'AGENT_WARNING',
  { code?: string; [key: string]: unknown }
>;

export type RepositoryClonedEvent = BaseMonitoringEvent<
  'REPOSITORY_CLONED',
  { repoFullName?: string; branch?: string; [key: string]: unknown }
>;
export type BranchCreatedEvent = BaseMonitoringEvent<
  'BRANCH_CREATED',
  { baseBranch?: string; targetBranch?: string; [key: string]: unknown }
>;
export type CodeChangesCommittedEvent = BaseMonitoringEvent<
  'CODE_CHANGES_COMMITTED',
  { commitSha?: string; modifiedFiles?: string[]; [key: string]: unknown }
>;
export type PullRequestCreatedEvent = BaseMonitoringEvent<
  'PULL_REQUEST_CREATED',
  {
    pullRequestUrl?: string;
    pullRequestNumber?: number;
    targetBranch?: string;
    commitSha?: string;
    [key: string]: unknown;
  }
>;
export type PullRequestUpdatedEvent = BaseMonitoringEvent<
  'PULL_REQUEST_UPDATED',
  { pullRequestUrl?: string; pullRequestNumber?: number; action?: string; [key: string]: unknown }
>;

export type GenericMonitoringEvent = BaseMonitoringEvent<
  | 'CONTAINER_STARTED'
  | 'DEPENDENCIES_INSTALLED'
  | 'COMMAND_EXECUTED'
  | 'TESTS_STARTED'
  | 'TESTS_COMPLETED'
  | 'COMMIT_CREATED'
  | 'IMAGE_PULL_FAILED'
  | 'POD_SCHEDULE_FAILED'
  | 'CREDENTIAL_RETRIEVAL_FAILED'
  | 'JOB_CREATION_FAILED'
  | 'REPOSITORY_CLONE_FAILED'
  | 'EXECUTION_TIMEOUT',
  Record<string, unknown>
>;

export type MonitoringEvent =
  | AgentCreatedEvent
  | AgentQueuedEvent
  | AgentProvisioningEvent
  | AgentStartingEvent
  | AgentStartedEvent
  | AgentCompletedEvent
  | AgentFailedEvent
  | AgentCancelledEvent
  | AgentTimedOutEvent
  | AgentProgressEvent
  | AgentLogEvent
  | AgentMessageEvent
  | AgentHeartbeatEvent
  | AgentErrorEvent
  | AgentWarningEvent
  | RepositoryClonedEvent
  | BranchCreatedEvent
  | CodeChangesCommittedEvent
  | PullRequestCreatedEvent
  | PullRequestUpdatedEvent
  | GenericMonitoringEvent;
