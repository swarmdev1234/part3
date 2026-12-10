import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import RedisMock from 'ioredis-mock';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import {
  setMongoDatabase,
  getAgentEventsCollection,
  getAgentSessionsCollection,
} from '../../src/infrastructure/mongodb/connection.js';
import { ensureMongoIndexes } from '../../src/infrastructure/mongodb/indexes.js';
import { setCustomRedisClient } from '../../src/infrastructure/redis/connection.js';
import { setCustomEventQueue } from '../../src/infrastructure/queues/event.queue.js';
import { eventsProcessor, type QueuedEventJobPayload } from '../../src/modules/events/events.processor.js';
import { realtimePublisher } from '../../src/modules/realtime/realtime.publisher.js';

describe('Event Ingestion & Async Processing Pipeline (Integration)', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let app: FastifyInstance;
  const enqueuedJobs: QueuedEventJobPayload[] = [];
  const pendingPromises: Promise<unknown>[] = [];

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_ingestion'));
    await ensureMongoIndexes();
    setCustomRedisClient(new RedisMock() as unknown as never);

    setCustomEventQueue({
      async enqueue(payload) {
        enqueuedJobs.push(payload);
        const task = Promise.resolve().then(() => eventsProcessor.process(payload));
        pendingPromises.push(task);
        await task;
        return { jobId: payload.event.eventId };
      },
      async close() {},
    });

    app = await buildApp();
    await app.ready();
  });

  beforeEach(async () => {
    enqueuedJobs.length = 0;
    pendingPromises.length = 0;
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});
  });

  afterAll(async () => {
    setCustomEventQueue(null);
    await app?.close();
    await client?.close();
    await mongod?.stop();
  });

  it('rejects unauthorized ingestion requests with 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/events',
      payload: {
        eventId: 'evt_unauth',
        schemaVersion: 1,
        eventType: 'AGENT_CREATED',
        agentId: 'agent_1',
        timestamp: new Date().toISOString(),
        source: 'aol',
        severity: 'info',
        message: 'Should fail',
      },
    });

    expect(res.statusCode).toBe(401);
  });

  it('rejects worker requests attempting to report for a different scoped X-Agent-Id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/events',
      headers: {
        authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}`,
        'x-agent-id': 'agent_A',
      },
      payload: {
        eventId: 'evt_spoof',
        schemaVersion: 1,
        eventType: 'AGENT_LOG',
        agentId: 'agent_B',
        timestamp: new Date().toISOString(),
        source: 'agent-worker',
        severity: 'info',
        message: 'Spoofed agentId',
      },
    });

    expect(res.statusCode).toBe(403);
  });

  it('rejects malformed payloads with 400 and oversized payloads with 413', async () => {
    const badRes = await app.inject({
      method: 'POST',
      url: '/internal/v1/events',
      headers: {
        'x-service-token': env.MONITORING_SERVICE_AUTH_SECRET,
      },
      payload: { eventId: 'evt_bad', agentId: 'agent_1' },
    });
    expect(badRes.statusCode).toBe(400);

    const largeMessage = 'x'.repeat(env.EVENT_MAX_PAYLOAD_BYTES + 1024);
    const largeRes = await app.inject({
      method: 'POST',
      url: '/internal/v1/events',
      headers: {
        'x-service-token': env.MONITORING_SERVICE_AUTH_SECRET,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        eventId: 'evt_huge',
        schemaVersion: 1,
        eventType: 'AGENT_LOG',
        agentId: 'agent_1',
        timestamp: new Date().toISOString(),
        source: 'agent-worker',
        severity: 'info',
        message: largeMessage,
      }),
    });
    expect(largeRes.statusCode).toBe(413);
  });

  it('accepts valid events, scrubs secrets, processes idempotently on retry, and supports alias route', async () => {
    const eventPayload = {
      eventId: 'evt_retry_1',
      schemaVersion: 1,
      eventType: 'AGENT_STARTED',
      agentId: 'agent_pipe_1',
      executionId: 'exec_pipe_1',
      correlationId: 'corr_pipe_1',
      timestamp: '2026-12-11T00:00:00.000Z',
      source: 'aol',
      severity: 'info',
      message: 'Started with ghs_secret1234567890',
      payload: {
        podName: 'agent-pipe-1-pod',
        token: 'ghs_anotherSecret987654',
      },
    };

    const res1 = await app.inject({
      method: 'POST',
      url: '/internal/v1/events',
      headers: { authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}` },
      payload: eventPayload,
    });
    expect(res1.statusCode).toBe(202);
    const body1 = res1.json();
    expect(body1.accepted).toBe(true);
    expect(body1.eventId).toBe('evt_retry_1');

    // Retry via compatibility alias endpoint
    const res2 = await app.inject({
      method: 'POST',
      url: '/internal/v1/agents/events',
      headers: { authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}` },
      payload: eventPayload,
    });
    expect(res2.statusCode).toBe(202);

    const events = await getAgentEventsCollection().find({ agentId: 'agent_pipe_1' }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe('Started with [REDACTED_GITHUB_TOKEN]');
    expect(events[0].metadata.token).toBe('[REDACTED]');
    expect(events[0].metadata.podName).toBe('agent-pipe-1-pod');

    const session = await getAgentSessionsCollection().findOne({ agentId: 'agent_pipe_1' });
    expect(session?.currentStatus).toBe('RUNNING');
    expect(session?.eventCount).toBe(1);
  });
});
