import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { env } from '../../src/config/env.js';
import {
  setMongoDatabase,
  getAgentEventsCollection,
  getAgentSessionsCollection,
} from '../../src/infrastructure/mongodb/connection.js';
import { ensureMongoIndexes } from '../../src/infrastructure/mongodb/indexes.js';
import {
  computeCoreTransitionSteps,
  eventsProcessor,
} from '../../src/modules/events/events.processor.js';
import { realtimePublisher } from '../../src/modules/realtime/realtime.publisher.js';

describe('Core Backend Status Synchronization', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  const originalSyncFlag = env.CORE_STATUS_SYNC_ENABLED;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_core_sync'));
    await ensureMongoIndexes();
  });

  beforeEach(async () => {
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});
    env.CORE_STATUS_SYNC_ENABLED = true;
  });

  afterAll(async () => {
    env.CORE_STATUS_SYNC_ENABLED = originalSyncFlag;
    globalThis.fetch = originalFetch;
    await client?.close();
    await mongod?.stop();
  });

  it('computes valid transition bridges compatible with swarmdev-core state machine', () => {
    expect(computeCoreTransitionSteps(undefined, 'CREATED')).toEqual([]);
    expect(computeCoreTransitionSteps(undefined, 'QUEUED')).toEqual(['QUEUED']);
    expect(computeCoreTransitionSteps('QUEUED', 'RUNNING')).toEqual([
      'PROVISIONING',
      'STARTING',
      'RUNNING',
    ]);
    expect(computeCoreTransitionSteps('PROVISIONING', 'COMPLETED')).toEqual([
      'STARTING',
      'RUNNING',
      'COMPLETED',
    ]);
    expect(computeCoreTransitionSteps('RUNNING', 'COMPLETED')).toEqual(['COMPLETED']);
    expect(computeCoreTransitionSteps('COMPLETED', 'RUNNING')).toEqual([]);
  });

  it('bridges skipped states and forwards nested PR metadata from agent-worker to Core Backend', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];

    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) ?? {},
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    // 1. AGENT_CREATED should be skipped for Core
    await eventsProcessor.process({
      event: {
        eventId: 'evt_cs_1',
        schemaVersion: 1,
        eventType: 'AGENT_CREATED',
        agentId: 'agent_cs_1',
        executionId: 'exec_cs_1',
        correlationId: 'corr_cs_1',
        timestamp: '2026-12-11T00:00:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Created',
        metadata: {},
      },
      ingestedAt: '2026-12-11T00:00:00.100Z',
    });
    expect(calls).toHaveLength(0);

    // 2. AGENT_STARTED arrives directly -> bridges PROVISIONING, STARTING, RUNNING
    await eventsProcessor.process({
      event: {
        eventId: 'evt_cs_2',
        schemaVersion: 1,
        eventType: 'AGENT_STARTED',
        agentId: 'agent_cs_1',
        executionId: 'exec_cs_1',
        correlationId: 'corr_cs_1',
        timestamp: '2026-12-11T00:01:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Started',
        metadata: {},
      },
      ingestedAt: '2026-12-11T00:01:00.100Z',
    });
    expect(calls.map((c) => c.body.status)).toEqual(['PROVISIONING', 'STARTING', 'RUNNING']);
    expect(calls[0].url).toContain('/internal/v1/agent-events/status');
    expect(calls[0].headers['X-Service-Token']).toBe(env.CORE_MONITORING_SERVICE_TOKEN);

    // 3. AGENT_COMPLETED from agent-worker carries nested pullRequest + branchName + commitSha
    await eventsProcessor.process({
      event: {
        eventId: 'evt_cs_3',
        schemaVersion: 1,
        eventType: 'AGENT_COMPLETED',
        agentId: 'agent_cs_1',
        executionId: 'exec_cs_1',
        correlationId: 'corr_cs_1',
        timestamp: '2026-12-11T00:02:00.000Z',
        source: 'agent-worker',
        severity: 'info',
        message: 'Completed',
        payload: {
          branchName: 'swarmdev/agent_cs_1',
          commitSha: 'abc123def456',
          pullRequest: {
            number: 42,
            url: 'https://github.com/example/repo/pull/42',
          },
        },
      } as unknown as never,
      ingestedAt: '2026-12-11T00:02:00.100Z',
    });

    const completedCall = calls[calls.length - 1];
    expect(completedCall.body.status).toBe('COMPLETED');
    expect(completedCall.body.pullRequestUrl).toBe('https://github.com/example/repo/pull/42');
    expect(completedCall.body.pullRequestNumber).toBe(42);
    expect(completedCall.body.branchName).toBe('swarmdev/agent_cs_1');
    expect(completedCall.body.commitSha).toBe('abc123def456');
  });
});
