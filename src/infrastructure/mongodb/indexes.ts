import {
  getAgentEventsCollection,
  getAgentSessionsCollection,
  getDeadLetterEventsCollection,
} from './connection.js';
import { logger } from '../../shared/logger/logger.js';

export async function ensureMongoIndexes(): Promise<void> {
  const events = getAgentEventsCollection();
  const sessions = getAgentSessionsCollection();
  const dlq = getDeadLetterEventsCollection();

  await Promise.all([
    // Immutable event store indexes
    events.createIndex({ eventId: 1 }, { unique: true, name: 'uniq_event_id' }),
    events.createIndex({ agentId: 1, eventTimestamp: 1 }, { name: 'idx_agent_timestamp' }),
    events.createIndex({ taskId: 1, eventTimestamp: 1 }, { name: 'idx_task_timestamp', sparse: true }),
    events.createIndex({ eventType: 1, eventTimestamp: 1 }, { name: 'idx_type_timestamp' }),
    events.createIndex({ agentId: 1, eventType: 1, eventTimestamp: 1 }, { name: 'idx_agent_type_timestamp' }),

    // Derived agent summary indexes
    sessions.createIndex({ agentId: 1 }, { unique: true, name: 'uniq_session_agent_id' }),
    sessions.createIndex({ currentStatus: 1, updatedAt: -1 }, { name: 'idx_status_updated' }),
    sessions.createIndex({ repositoryId: 1, updatedAt: -1 }, { name: 'idx_repo_updated', sparse: true }),
    sessions.createIndex({ taskId: 1, updatedAt: -1 }, { name: 'idx_task_updated', sparse: true }),
    sessions.createIndex({ userId: 1, updatedAt: -1 }, { name: 'idx_user_updated', sparse: true }),
    sessions.createIndex({ currentStatus: 1, lastHeartbeatAt: 1 }, { name: 'idx_status_heartbeat' }),

    // Dead-letter inspection index
    dlq.createIndex({ failedAt: -1 }, { name: 'idx_dlq_failed_at' }),
  ]);

  logger.info('MongoDB monitoring indexes verified');
}
