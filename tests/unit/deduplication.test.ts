import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import {
  setMongoDatabase,
  getAgentEventsCollection,
  getAgentSessionsCollection,
} from '../../src/infrastructure/mongodb/connection.js';
import { ensureMongoIndexes } from '../../src/infrastructure/mongodb/indexes.js';
import { eventsProcessor } from '../../src/modules/events/events.processor.js';
import { realtimePublisher } from '../../src/modules/realtime/realtime.publisher.js';

describe('Idempotent Deduplication & Out-of-Order Event Handling', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_dedup'));
    await ensureMongoIndexes();
  });

  beforeEach(async () => {
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});
  });

  afterAll(async () => {
    await client?.close();
    await mongod?.stop();
  });

  it('deduplicates repeated eventId deliveries without mutating summary twice', async () => {
    const payload = {
      event: {
        eventId: 'evt_dup_1',
        schemaVersion: 1 as const,
        eventType: 'AGENT_STARTED' as const,
        agentId: 'agent_dup_1',
        timestamp: '2026-12-11T00:00:00.000Z',
        source: 'aol' as const,
        severity: 'info' as const,
        message: 'Started',
        metadata: { podName: 'pod-1' },
      },
      ingestedAt: '2026-12-11T00:00:00.100Z',
    };

    const first = await eventsProcessor.process(payload);
    const second = await eventsProcessor.process(payload);

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);

    const eventCount = await getAgentEventsCollection().countDocuments({ agentId: 'agent_dup_1' });
    const session = await getAgentSessionsCollection().findOne({ agentId: 'agent_dup_1' });
    expect(eventCount).toBe(1);
    expect(session?.eventCount).toBe(1);
  });

  it('preserves immutable history while preventing delayed events from regressing terminal status', async () => {
    await eventsProcessor.process({
      event: {
        eventId: 'evt_ooo_complete',
        schemaVersion: 1,
        eventType: 'AGENT_COMPLETED',
        agentId: 'agent_ooo_1',
        timestamp: '2026-12-11T00:05:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Completed',
        metadata: {
          pullRequestUrl: 'https://github.com/org/repo/pull/99',
        },
      },
      ingestedAt: '2026-12-11T00:05:00.100Z',
    });

    // Delayed AGENT_STARTED arrives afterward with an earlier timestamp
    await eventsProcessor.process({
      event: {
        eventId: 'evt_ooo_started',
        schemaVersion: 1,
        eventType: 'AGENT_STARTED',
        agentId: 'agent_ooo_1',
        timestamp: '2026-12-11T00:01:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Delayed start event',
        metadata: {},
      },
      ingestedAt: '2026-12-11T00:05:01.000Z',
    });

    const session = await getAgentSessionsCollection().findOne({ agentId: 'agent_ooo_1' });
    const events = await getAgentEventsCollection()
      .find({ agentId: 'agent_ooo_1' })
      .sort({ eventTimestamp: 1 })
      .toArray();

    expect(session?.currentStatus).toBe('COMPLETED');
    expect(session?.startedAt).toBe('2026-12-11T00:01:00.000Z');
    expect(session?.latestMessage).toBe('Completed');
    expect(events).toHaveLength(2);
    expect(events[0].eventType).toBe('AGENT_STARTED');
    expect(events[1].eventType).toBe('AGENT_COMPLETED');
  });
});
