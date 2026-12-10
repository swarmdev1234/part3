import type { ObjectId } from 'mongodb';
import type { EventSeverity, EventSource, MonitoringEventType } from '../../modules/events/events.types.js';
import type { AgentLifecycleStatus } from '../../modules/agents/agents.types.js';

export interface AgentEventDoc {
  _id?: ObjectId;
  eventId: string;
  schemaVersion: 1;
  agentId: string;
  executionId?: string;
  correlationId?: string;
  projectId?: string;
  taskId?: string;
  repositoryId?: string;
  installationId?: number;
  userId?: string;
  eventType: MonitoringEventType;
  source: EventSource;
  severity: EventSeverity;
  message: string;
  metadata: Record<string, unknown>;
  eventTimestamp: string;
  ingestedAt: string;
  processedAt: string;
}

export interface AgentSessionDoc {
  _id?: ObjectId;
  agentId: string;
  executionId?: string;
  correlationId?: string;
  projectId?: string;
  taskId?: string;
  repositoryId?: string;
  installationId?: number;
  userId?: string;
  currentStatus: AgentLifecycleStatus;
  startedAt?: string;
  completedAt?: string;
  lastHeartbeatAt?: string;
  lastProgressAt?: string;
  progress: number;
  latestMessage: string;
  latestSeverity: EventSeverity;
  latestEventTimestamp: string;
  pullRequestUrl?: string;
  pullRequestNumber?: number;
  branchName?: string;
  commitSha?: string;
  failureSummary?: string;
  coreSyncedStatus?: AgentLifecycleStatus;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DeadLetterEventDoc {
  _id?: ObjectId;
  eventId?: string;
  agentId?: string;
  rawPayload: unknown;
  errorMessage: string;
  attemptsMade: number;
  failedAt: string;
}
