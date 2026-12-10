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
import { realtimeSubscriber } from '../../src/modules/realtime/realtime.subscriber.js';

describe('Real-Time SSE Streaming & Authorization (Integration)', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let app: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    realtimePublisher.setRedisEnabled(false);
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    setMongoDatabase(client.db('test_monitoring_sse'));
    await ensureMongoIndexes();
    setCustomRedisClient(new RedisMock() as unknown as never);

    await realtimeSubscriber.start();
    app = await buildApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    realtimeSubscriber.clearForTests();
    await getAgentEventsCollection().deleteMany({});
    await getAgentSessionsCollection().deleteMany({});
  });

  afterAll(async () => {
    await realtimeSubscriber.stop();
    await app?.close();
    await client?.close();
    await mongod?.stop();
  });

  it('streams live processed events via SSE, enforces ownership, and replays missed events', async () => {
    await eventsProcessor.process({
      event: {
        eventId: 'evt_sse_1',
        schemaVersion: 1,
        eventType: 'AGENT_CREATED',
        agentId: 'agent_sse_1',
        userId: 'user_sse_1',
        timestamp: '2026-12-11T00:00:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Created',
        metadata: {},
      },
      ingestedAt: '2026-12-11T00:00:00.100Z',
    });

    // Different user must receive 403
    const forbiddenRes = await fetch(`${baseUrl}/api/v1/agents/agent_sse_1/stream`, {
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': 'user_other',
      },
    });
    expect(forbiddenRes.status).toBe(403);

    const abortController = new AbortController();
    const decoder = new TextDecoder();
    const readUntil = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      marker: string,
      existing = ''
    ): Promise<string> => {
      let buffer = existing;
      while (!buffer.includes(marker)) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    };

    try {
      const sseRes = await fetch(`${baseUrl}/api/v1/agents/agent_sse_1/stream`, {
        headers: {
          'x-service-token': env.BFF_SERVICE_TOKEN,
          'x-user-id': 'user_sse_1',
        },
        signal: abortController.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

      const reader = sseRes.body!.getReader();
      let buffer = await readUntil(reader, 'event: connected');
      expect(buffer).toContain('event: connected');

      // Trigger a newly processed event
      await eventsProcessor.process({
        event: {
          eventId: 'evt_sse_2',
          schemaVersion: 1,
          eventType: 'AGENT_PROGRESS',
          agentId: 'agent_sse_1',
          userId: 'user_sse_1',
          timestamp: '2026-12-11T00:01:00.000Z',
          source: 'agent-worker',
          severity: 'info',
          message: 'Halfway done',
          metadata: { progress: 50 },
        },
        ingestedAt: '2026-12-11T00:01:00.100Z',
      });

      buffer = await readUntil(reader, 'evt_sse_2', buffer);
      expect(buffer).toContain('id: evt_sse_2');
      expect(buffer).toContain('event: AGENT_PROGRESS');
      expect(buffer).toContain('Halfway done');
    } finally {
      abortController.abort();
    }

    // Test replay via Last-Event-ID on reconnect
    await eventsProcessor.process({
      event: {
        eventId: 'evt_sse_3',
        schemaVersion: 1,
        eventType: 'AGENT_COMPLETED',
        agentId: 'agent_sse_1',
        userId: 'user_sse_1',
        timestamp: '2026-12-11T00:02:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Completed',
        metadata: {},
      },
      ingestedAt: '2026-12-11T00:02:00.100Z',
    });

    const replayAbort = new AbortController();
    try {
      const replayRes = await fetch(`${baseUrl}/api/v1/agents/agent_sse_1/stream`, {
        headers: {
          'x-service-token': env.BFF_SERVICE_TOKEN,
          'x-user-id': 'user_sse_1',
          'last-event-id': 'evt_sse_1',
        },
        signal: replayAbort.signal,
      });
      expect(replayRes.status).toBe(200);
      const replayReader = replayRes.body!.getReader();
      const combined = await readUntil(replayReader, 'evt_sse_3');
      expect(combined).toContain('evt_sse_2');
      expect(combined).toContain('evt_sse_3');
    } finally {
      replayAbort.abort();
    }
  });
});
