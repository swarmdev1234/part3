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
import { eventsProcessor } from '../../src/modules/events/events.processor.js';
import { realtimePublisher } from '../../src/modules/realtime/realtime.publisher.js';

describe('Monitoring Read APIs, Filters, Pagination, Logs, Timeline & Health (Integration)', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let app: FastifyInstance;

  const bffHeaders = (userId: string, role: 'user' | 'admin' = 'user') => ({
    'x-service-token': env.BFF_SERVICE_TOKEN,
    'x-user-id': userId,
    'x-user-role': role,
  });

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_apis'));
    await ensureMongoIndexes();
    setCustomRedisClient(new RedisMock() as unknown as never);

    app = await buildApp();
    await app.ready();
  });

  beforeEach(async () => {
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});

    // Seed two agents owned by different users with consistent chronological timestamps
    const nowMs = Date.now();
    const events = [
      {
        eventId: 'evt_a1',
        schemaVersion: 1 as const,
        eventType: 'AGENT_CREATED' as const,
        agentId: 'agent_user1',
        taskId: 'task_100',
        repositoryId: 'repo_alpha',
        userId: 'user_1',
        timestamp: new Date(nowMs - 180_000).toISOString(),
        source: 'aol' as const,
        severity: 'info' as const,
        message: 'Created agent_user1',
        metadata: {},
      },
      {
        eventId: 'evt_a2',
        schemaVersion: 1 as const,
        eventType: 'AGENT_STARTED' as const,
        agentId: 'agent_user1',
        taskId: 'task_100',
        repositoryId: 'repo_alpha',
        userId: 'user_1',
        timestamp: new Date(nowMs - 150_000).toISOString(),
        source: 'aol' as const,
        severity: 'info' as const,
        message: 'Running',
        metadata: { podName: 'pod-u1' },
      },
      {
        eventId: 'evt_a3',
        schemaVersion: 1 as const,
        eventType: 'AGENT_LOG' as const,
        agentId: 'agent_user1',
        taskId: 'task_100',
        repositoryId: 'repo_alpha',
        userId: 'user_1',
        timestamp: new Date(nowMs - 135_000).toISOString(),
        source: 'agent-worker' as const,
        severity: 'info' as const,
        message: 'Installing dependencies',
        metadata: { stream: 'stdout', line: 'npm ci completed' },
      },
      {
        eventId: 'evt_a4',
        schemaVersion: 1 as const,
        eventType: 'AGENT_HEARTBEAT' as const,
        agentId: 'agent_user1',
        taskId: 'task_100',
        repositoryId: 'repo_alpha',
        userId: 'user_1',
        timestamp: new Date(nowMs - 120_000).toISOString(),
        source: 'agent-worker' as const,
        severity: 'debug' as const,
        message: 'Heartbeat',
        metadata: { uptimeSeconds: 30 },
      },
      {
        eventId: 'evt_b1',
        schemaVersion: 1 as const,
        eventType: 'AGENT_COMPLETED' as const,
        agentId: 'agent_user2',
        taskId: 'task_200',
        repositoryId: 'repo_beta',
        userId: 'user_2',
        timestamp: new Date(nowMs - 60_000).toISOString(),
        source: 'aol' as const,
        severity: 'info' as const,
        message: 'Done',
        metadata: { pullRequestUrl: 'https://github.com/org/beta/pull/5' },
      },
    ];

    for (const ev of events) {
      await eventsProcessor.process({ event: ev, ingestedAt: ev.timestamp });
    }
  });

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await mongod?.stop();
  });

  it('rejects unauthenticated requests and enforces user ownership isolation', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/v1/agents' });
    expect(unauth.statusCode).toBe(401);

    // user_1 cannot inspect user_2's agent by guessing agentId
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user2',
      headers: bffHeaders('user_1'),
    });
    expect(forbidden.statusCode).toBe(403);

    // user_1 list only returns user_1's agents
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents',
      headers: bffHeaders('user_1'),
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json();
    expect(listBody.agents).toHaveLength(1);
    expect(listBody.agents[0].agentId).toBe('agent_user1');
  });

  it('filters by status, repositoryId, taskId and paginates results for admin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/agents?status=COMPLETED&repositoryId=repo_beta&taskId=task_200&page=1&limit=10',
      headers: bffHeaders('admin_1', 'admin'),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.agents).toHaveLength(1);
    expect(body.agents[0].agentId).toBe('agent_user2');
    expect(body.agents[0].pullRequestUrl).toBe('https://github.com/org/beta/pull/5');
    expect(body.pagination.total).toBe(1);
  });

  it('returns summary, paginated events, logs, timeline, and stale health status', async () => {
    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user1',
      headers: bffHeaders('user_1'),
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().agent.currentStatus).toBe('RUNNING');

    const eventsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user1/events?page=1&limit=2',
      headers: bffHeaders('user_1'),
    });
    expect(eventsRes.statusCode).toBe(200);
    expect(eventsRes.json().events).toHaveLength(2);
    expect(eventsRes.json().pagination.total).toBe(4);
    expect(eventsRes.json().pagination.totalPages).toBe(2);

    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user1/logs?stream=stdout',
      headers: bffHeaders('user_1'),
    });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().logs).toHaveLength(1);
    expect(logsRes.json().logs[0].message).toBe('npm ci completed');

    const timelineRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user1/timeline',
      headers: bffHeaders('user_1'),
    });
    expect(timelineRes.statusCode).toBe(200);
    expect(timelineRes.json().timeline).toHaveLength(4);
    expect(timelineRes.json().timeline[0].title).toBe('Agent Created');

    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/agent_user1/health',
      headers: bffHeaders('user_1'),
    });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().health.isStale).toBe(true);
    expect(healthRes.json().health.healthState).toBe('stale');
    expect(healthRes.json().health.currentStatus).toBe('RUNNING');
  });

  it('exposes /health, /ready, and /metrics', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    const ready = await app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');
    expect(ready.json().dependencies.mongodb.status).toBe('healthy');
    expect(ready.json().dependencies.redis.status).toBe('healthy');

    const metrics = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metrics.statusCode).toBe(200);
    expect(metrics.json().totalSessions).toBe(2);
    expect(metrics.json().totalEvents).toBe(5);
  });
});
