import { z } from 'zod';
import { redactRecord, redactString } from '../../shared/utils/redaction.js';
import type { MonitoringEvent } from './events.types.js';

export const EventSourceSchema = z.enum(['aol', 'agent-worker']);
export const EventSeveritySchema = z.enum(['debug', 'info', 'warn', 'error']);

const isoTimestampSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/));

const baseFields = {
  eventId: z.string().min(1, 'eventId is required').max(128),
  schemaVersion: z.literal(1).default(1),
  agentId: z.string().min(1, 'agentId is required').max(128),
  executionId: z.string().min(1).max(128).optional(),
  correlationId: z.string().min(1).max(128).optional(),
  projectId: z.string().min(1).max(128).optional(),
  taskId: z.string().min(1).max(128).optional(),
  repositoryId: z.string().min(1).max(256).optional(),
  installationId: z.coerce.number().int().positive().optional(),
  userId: z.string().min(1).max(128).optional(),
  timestamp: isoTimestampSchema,
  source: EventSourceSchema.default('aol'),
  severity: EventSeveritySchema.default('info'),
  message: z.string().min(1, 'message is required').max(16384),
  metadata: z.record(z.unknown()).optional(),
  // Compatibility alias used by swarmdev-aol & agent-worker
  payload: z.record(z.unknown()).optional(),
};

function makeEventVariant<TType extends string, TMeta extends z.ZodTypeAny>(
  eventType: TType,
  metaSchema: TMeta
) {
  return z.object({
    ...baseFields,
    eventType: z.literal(eventType),
    metadata: metaSchema.optional(),
    payload: metaSchema.optional(),
  });
}

const openMeta = z.record(z.unknown());

const AgentCreatedSchema = makeEventVariant(
  'AGENT_CREATED',
  z
    .object({
      commandId: z.string().optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
    })
    .passthrough()
);

const AgentQueuedSchema = makeEventVariant(
  'AGENT_QUEUED',
  z
    .object({
      queueName: z.string().optional(),
      position: z.number().int().nonnegative().optional(),
    })
    .passthrough()
);

const AgentProvisioningSchema = makeEventVariant(
  'AGENT_PROVISIONING',
  z
    .object({
      namespace: z.string().optional(),
      jobName: z.string().optional(),
    })
    .passthrough()
);

const AgentStartingSchema = makeEventVariant(
  'AGENT_STARTING',
  z
    .object({
      jobName: z.string().optional(),
      image: z.string().optional(),
    })
    .passthrough()
);

const AgentStartedSchema = makeEventVariant(
  'AGENT_STARTED',
  z
    .object({
      podName: z.string().optional(),
      nodeName: z.string().optional(),
    })
    .passthrough()
);

const AgentCompletedSchema = makeEventVariant(
  'AGENT_COMPLETED',
  z
    .object({
      summary: z.string().optional(),
      pullRequestUrl: z.string().url().optional(),
      pullRequestNumber: z.number().int().positive().optional(),
      pullRequest: z
        .object({
          number: z.number().int().positive().optional(),
          url: z.string().url().optional(),
        })
        .optional(),
      branchName: z.string().optional(),
      commitSha: z.string().optional(),
      logsSummary: z.string().optional(),
      durationMs: z.number().nonnegative().optional(),
    })
    .passthrough()
);

const AgentFailedSchema = makeEventVariant(
  'AGENT_FAILED',
  z
    .object({
      error: z.string().optional(),
      reason: z.string().optional(),
      failureCode: z.string().optional(),
      exitCode: z.number().int().optional(),
      logsSnippet: z.string().optional(),
    })
    .passthrough()
);

const AgentCancelledSchema = makeEventVariant(
  'AGENT_CANCELLED',
  z
    .object({
      reason: z.string().optional(),
      requestedBy: z.string().optional(),
    })
    .passthrough()
);

const AgentTimedOutSchema = makeEventVariant(
  'AGENT_TIMED_OUT',
  z
    .object({
      timeoutSeconds: z.number().positive().optional(),
    })
    .passthrough()
);

const AgentProgressSchema = makeEventVariant(
  'AGENT_PROGRESS',
  z
    .object({
      progress: z.number().min(0).max(100).optional(),
      stage: z.string().optional(),
      step: z.string().optional(),
    })
    .passthrough()
);

const AgentLogSchema = makeEventVariant(
  'AGENT_LOG',
  z
    .object({
      stream: z.enum(['stdout', 'stderr']).optional(),
      line: z.string().optional(),
      stage: z.string().optional(),
    })
    .passthrough()
);

const AgentMessageSchema = makeEventVariant(
  'AGENT_MESSAGE',
  z
    .object({
      stage: z.string().optional(),
    })
    .passthrough()
);

const AgentHeartbeatSchema = makeEventVariant(
  'AGENT_HEARTBEAT',
  z
    .object({
      uptimeSeconds: z.number().nonnegative().optional(),
      uptimeMs: z.number().nonnegative().optional(),
      memoryUsageMb: z.number().nonnegative().optional(),
    })
    .passthrough()
);

const AgentErrorSchema = makeEventVariant(
  'AGENT_ERROR',
  z
    .object({
      error: z.string().optional(),
      code: z.string().optional(),
      recoverable: z.boolean().optional(),
    })
    .passthrough()
);

const AgentWarningSchema = makeEventVariant(
  'AGENT_WARNING',
  z
    .object({
      code: z.string().optional(),
    })
    .passthrough()
);

const RepositoryClonedSchema = makeEventVariant(
  'REPOSITORY_CLONED',
  z
    .object({
      repoFullName: z.string().optional(),
      branch: z.string().optional(),
    })
    .passthrough()
);

const BranchCreatedSchema = makeEventVariant(
  'BRANCH_CREATED',
  z
    .object({
      baseBranch: z.string().optional(),
      targetBranch: z.string().optional(),
    })
    .passthrough()
);

const CodeChangesCommittedSchema = makeEventVariant(
  'CODE_CHANGES_COMMITTED',
  z
    .object({
      commitSha: z.string().optional(),
      modifiedFiles: z.array(z.string()).optional(),
    })
    .passthrough()
);

const PullRequestCreatedSchema = makeEventVariant(
  'PULL_REQUEST_CREATED',
  z
    .object({
      pullRequestUrl: z.string().url().optional(),
      pullRequestNumber: z.number().int().positive().optional(),
      targetBranch: z.string().optional(),
      commitSha: z.string().optional(),
    })
    .passthrough()
);

const PullRequestUpdatedSchema = makeEventVariant(
  'PULL_REQUEST_UPDATED',
  z
    .object({
      pullRequestUrl: z.string().url().optional(),
      pullRequestNumber: z.number().int().positive().optional(),
      action: z.string().optional(),
    })
    .passthrough()
);

const ContainerStartedSchema = makeEventVariant('CONTAINER_STARTED', openMeta);
const DependenciesInstalledSchema = makeEventVariant('DEPENDENCIES_INSTALLED', openMeta);
const CommandExecutedSchema = makeEventVariant('COMMAND_EXECUTED', openMeta);
const TestsStartedSchema = makeEventVariant('TESTS_STARTED', openMeta);
const TestsCompletedSchema = makeEventVariant('TESTS_COMPLETED', openMeta);
const CommitCreatedSchema = makeEventVariant('COMMIT_CREATED', openMeta);
const ImagePullFailedSchema = makeEventVariant('IMAGE_PULL_FAILED', openMeta);
const PodScheduleFailedSchema = makeEventVariant('POD_SCHEDULE_FAILED', openMeta);
const CredentialRetrievalFailedSchema = makeEventVariant('CREDENTIAL_RETRIEVAL_FAILED', openMeta);
const JobCreationFailedSchema = makeEventVariant('JOB_CREATION_FAILED', openMeta);
const RepositoryCloneFailedSchema = makeEventVariant('REPOSITORY_CLONE_FAILED', openMeta);
const ExecutionTimeoutSchema = makeEventVariant('EXECUTION_TIMEOUT', openMeta);

export const MonitoringEventInputSchema = z.discriminatedUnion('eventType', [
  AgentCreatedSchema,
  AgentQueuedSchema,
  AgentProvisioningSchema,
  AgentStartingSchema,
  AgentStartedSchema,
  AgentCompletedSchema,
  AgentFailedSchema,
  AgentCancelledSchema,
  AgentTimedOutSchema,
  AgentProgressSchema,
  AgentLogSchema,
  AgentMessageSchema,
  AgentHeartbeatSchema,
  AgentErrorSchema,
  AgentWarningSchema,
  RepositoryClonedSchema,
  BranchCreatedSchema,
  CodeChangesCommittedSchema,
  PullRequestCreatedSchema,
  PullRequestUpdatedSchema,
  ContainerStartedSchema,
  DependenciesInstalledSchema,
  CommandExecutedSchema,
  TestsStartedSchema,
  TestsCompletedSchema,
  CommitCreatedSchema,
  ImagePullFailedSchema,
  PodScheduleFailedSchema,
  CredentialRetrievalFailedSchema,
  JobCreationFailedSchema,
  RepositoryCloneFailedSchema,
  ExecutionTimeoutSchema,
]);

export type MonitoringEventInput = z.infer<typeof MonitoringEventInputSchema>;

/**
 * Validates, normalizes `payload` -> `metadata`, and redacts sensitive secrets.
 */
export function normalizeMonitoringEvent(raw: unknown): MonitoringEvent {
  const parsed = MonitoringEventInputSchema.parse(raw);
  const rawMetadata = parsed.metadata ?? parsed.payload ?? {};
  const sanitizedMetadata = redactRecord(rawMetadata as Record<string, unknown>);

  return {
    eventId: parsed.eventId,
    schemaVersion: parsed.schemaVersion,
    eventType: parsed.eventType,
    agentId: parsed.agentId,
    ...(parsed.executionId ? { executionId: parsed.executionId } : {}),
    ...(parsed.correlationId ? { correlationId: parsed.correlationId } : {}),
    ...(parsed.projectId ? { projectId: parsed.projectId } : {}),
    ...(parsed.taskId ? { taskId: parsed.taskId } : {}),
    ...(parsed.repositoryId ? { repositoryId: parsed.repositoryId } : {}),
    ...(parsed.installationId !== undefined ? { installationId: parsed.installationId } : {}),
    ...(parsed.userId ? { userId: parsed.userId } : {}),
    timestamp: new Date(parsed.timestamp).toISOString(),
    source: parsed.source,
    severity: parsed.severity,
    message: redactString(parsed.message),
    metadata: sanitizedMetadata,
  } as MonitoringEvent;
}
