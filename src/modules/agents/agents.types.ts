export type AgentLifecycleStatus =
  | 'CREATED'
  | 'QUEUED'
  | 'PROVISIONING'
  | 'STARTING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT';

export const TERMINAL_AGENT_STATUSES: ReadonlySet<AgentLifecycleStatus> = new Set([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
]);

export const ACTIVE_HEARTBEAT_STATUSES: ReadonlySet<AgentLifecycleStatus> = new Set([
  'STARTING',
  'RUNNING',
]);

export interface AgentListFilters {
  status?: AgentLifecycleStatus;
  repositoryId?: string;
  taskId?: string;
  projectId?: string;
  userId?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

export interface AgentTimelineEntry {
  eventId: string;
  eventType: string;
  title: string;
  message: string;
  source: 'aol' | 'agent-worker';
  severity: 'debug' | 'info' | 'warn' | 'error';
  timestamp: string;
  metadata: Record<string, unknown>;
}

export interface AgentHealthStatus {
  agentId: string;
  currentStatus: AgentLifecycleStatus;
  isTerminal: boolean;
  isStale: boolean;
  healthState: 'healthy' | 'stale' | 'completed' | 'failed' | 'pending';
  lastHeartbeatAt: string | null;
  secondsSinceLastHeartbeat: number | null;
  heartbeatTimeoutSeconds: number;
  lastProgressAt: string | null;
  updatedAt: string;
}
