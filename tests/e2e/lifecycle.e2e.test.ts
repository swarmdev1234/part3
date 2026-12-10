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
import { eventsProcessor } from '../../src/modules/events/events.processor.js';
import { realtimePublisher } from '../../src/modules/realtime/realtime.publisher.js';
import { realtimeSubscriber } from '../../src/modules/realtime/realtime.subscriber.js';
import { buildDemoScenarioEvents } from '../../scripts/demo-events.js';

describe('Full Lifecycle End-to-End Monitoring Simulation', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let app: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_e2e'));
    await ensureMongoIndexes();
    setCustomRedisClient(new RedisMock() as unknown as never);

    setCustomEventQueue({
      async enqueue(payload) {
        await eventsProcessor.process(payload);
        return { jobId: payload.event.eventId };
      },
      async close() {},
    });

    await realtimeSubscriber.start();
    app = await buildApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Expected TCP address');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    realtimeSubscriber.clearForTests();
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});
  });

  afterAll(async () => {
    setCustomEventQueue(null);
    await realtimeSubscriber.stop();
    await app?.close();
    await client?.close();
    await mongod?.stop();
  });

  it('simulates complete success lifecycle, streams SSE, rejects duplicates, and builds timeline & logs', async () => {
    const events = buildDemoScenarioEvents({
      scenario: 'success',
      agentId: 'agent_e2e_success',
      userId: 'user_e2e',
    });

    const receivedRealtimeIds: string[] = [];
    const unsubscribe = realtimeSubscriber.subscribe({
      id: 'e2e-listener',
      agentId: 'agent_e2e_success',
      listener: (payload) => {
        receivedRealtimeIds.push(payload.event.eventId);
      },
    });

    for (const ev of events) {
      const res = await fetch(`${baseUrl}/internal/v1/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}`,
        },
        body: JSON.stringify(ev),
      });
      expect(res.status).toBe(202);
    }

    // Re-send a duplicate event and verify it does not duplicate persistence or SSE
    const dupRes = await fetch(`${baseUrl}/internal/v1/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}`,
      },
      body: JSON.stringify(events[0]),
    });
    expect(dupRes.status).toBe(202);

    unsubscribe();

    expect(receivedRealtimeIds).toHaveLength(events.length);

    const bffHeaders = {
      'X-Service-Token': env.BFF_SERVICE_TOKEN,
      'X-User-Id': 'user_e2e',
    };

    const summaryRes = await fetch(`${baseUrl}/api/v1/agents/agent_e2e_success`, {
      headers: bffHeaders,
    });
    expect(summaryRes.status).toBe(200);
    const summaryBody = (await summaryRes.json()) as {
      agent: { currentStatus: string; progress: number; pullRequestUrl: string; eventCount: number };
    };
    expect(summaryBody.agent.currentStatus).toBe('COMPLETED');
    expect(summaryBody.agent.progress).toBe(100);
    expect(summaryBody.agent.pullRequestUrl).toBe('https://github.com/example-org/sample-repo/pull/15');
    expect(summaryBody.agent.eventCount).toBe(events.length);

    const timelineRes = await fetch(`${baseUrl}/api/v1/agents/agent_e2e_success/timeline`, {
      headers: bffHeaders,
    });
    expect(timelineRes.status).toBe(200);
    const timelineBody = (await timelineRes.json()) as { timeline: Array<{ eventType: string }> };
    expect(timelineBody.timeline).toHaveLength(events.length);
    expect(timelineBody.timeline[0].eventType).toBe('AGENT_CREATED');
    expect(timelineBody.timeline[timelineBody.timeline.length - 1].eventType).toBe('AGENT_COMPLETED');

    const logsRes = await fetch(`${baseUrl}/api/v1/agents/agent_e2e_success/logs`, {
      headers: bffHeaders,
    });
    expect(logsRes.status).toBe(200);
    const logsBody = (await logsRes.json()) as { logs: Array<{ message: string }> };
    expect(logsBody.logs.length).toBeGreaterThanOrEqual(3);
  });

  it('simulates failure lifecycle and records failureSummary without losing logs', async () => {
    const events = buildDemoScenarioEvents({
      scenario: 'failure',
      agentId: 'agent_e2e_fail',
      userId: 'user_e2e',
    });

    for (const ev of events) {
      const res = await fetch(`${baseUrl}/internal/v1/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.MONITORING_SERVICE_AUTH_SECRET}`,
        },
        body: JSON.stringify(ev),
      });
      expect(res.status).toBe(202);
    }

    const bffHeaders = {
      'X-Service-Token': env.BFF_SERVICE_TOKEN,
      'X-User-Id': 'user_e2e',
    };

    const summaryRes = await fetch(`${baseUrl}/api/v1/agents/agent_e2e_fail`, {
      headers: bffHeaders,
    });
    expect(summaryRes.status).toBe(200);
    const summaryBody = (await summaryRes.json()) as {
      agent: { currentStatus: string; failureSummary: string };
    };
    expect(summaryBody.agent.currentStatus).toBe('FAILED');
    expect(summaryBody.agent.failureSummary).toContain('Unit test suite failed');

    const logsRes = await fetch(`${baseUrl}/api/v1/agents/agent_e2e_fail/logs?stream=stderr`, {
      headers: bffHeaders,
    });
    expect(logsRes.status).toBe(200);
    const logsBody = (await logsRes.json()) as { logs: Array<{ message: string }> };
    expect(logsBody.logs).toHaveLength(1);
    expect(logsBody.logs[0].message).toContain('Expected 401, received 500');
  });
});
