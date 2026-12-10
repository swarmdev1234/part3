import crypto from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import {
  assertUserCanAccessSession,
  requireUserContext,
} from '../../shared/auth/auth.middleware.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { agentsRepository } from '../agents/agents.repository.js';
import type { ProcessedRealtimePayload } from './realtime.publisher.js';
import { realtimeSubscriber } from './realtime.subscriber.js';

function formatReadableLine(
  timestamp: string,
  agentId: string,
  source: string,
  eventType: string,
  message: string
): string {
  const timeShort = timestamp.includes('T') ? timestamp.split('T')[1].replace('Z', '') : timestamp;
  return `[${timeShort}] [${agentId}] [${source}] [${eventType}] ${message}\n`;
}

function writeStreamItem(
  reply: FastifyReply,
  format: 'sse' | 'text',
  eventName: string,
  data: unknown,
  id?: string,
  textLine?: string
): void {
  if (reply.raw.destroyed || reply.raw.writableEnded) return;
  if (format === 'text') {
    if (textLine) {
      reply.raw.write(textLine);
    }
    return;
  }
  const idLine = id ? `id: ${id}\n` : '';
  reply.raw.write(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

function setupSseStream(
  req: FastifyRequest,
  reply: FastifyReply,
  activeCleanups: Set<() => void>,
  opts: {
    agentId?: string;
    userId?: string;
    lastEventId?: string;
    format?: 'sse' | 'text';
    historicalEvents?: Array<{
      eventId: string;
      eventType: string;
      agentId: string;
      source: string;
      eventTimestamp: string;
      message: string;
      metadata: Record<string, unknown>;
    }>;
  }
): void {
  const format = opts.format ?? 'sse';
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type':
      format === 'text' ? 'text/plain; charset=utf-8' : 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  writeStreamItem(
    reply,
    format,
    'connected',
    {
      agentId: opts.agentId ?? null,
      timestamp: new Date().toISOString(),
    },
    undefined,
    `--- Connected to live SwarmDev stream (${opts.agentId ?? 'all agents'}) ---\n`
  );

  const sentEventIds = new Set<string>();
  if (opts.historicalEvents) {
    for (const ev of opts.historicalEvents) {
      sentEventIds.add(ev.eventId);
      writeStreamItem(
        reply,
        format,
        ev.eventType,
        { event: ev },
        ev.eventId,
        formatReadableLine(ev.eventTimestamp, ev.agentId, ev.source, ev.eventType, ev.message)
      );
    }
  }

  if (opts.agentId && opts.lastEventId) {
    const replayEvents = realtimeSubscriber.getReplayEvents(opts.agentId, opts.lastEventId);
    for (const payload of replayEvents) {
      if (sentEventIds.has(payload.event.eventId)) continue;
      sentEventIds.add(payload.event.eventId);
      writeStreamItem(
        reply,
        format,
        payload.event.eventType,
        payload,
        payload.event.eventId,
        formatReadableLine(
          payload.event.eventTimestamp,
          payload.event.agentId,
          payload.event.source,
          payload.event.eventType,
          payload.event.message
        )
      );
    }
  }

  const subId = crypto.randomUUID();
  const unsubscribe = realtimeSubscriber.subscribe({
    id: subId,
    agentId: opts.agentId,
    userId: opts.userId,
    listener: (payload: ProcessedRealtimePayload) => {
      if (sentEventIds.has(payload.event.eventId)) return;
      sentEventIds.add(payload.event.eventId);
      if (sentEventIds.size > 2000) {
        const first = sentEventIds.values().next().value;
        if (first) sentEventIds.delete(first);
      }
      writeStreamItem(
        reply,
        format,
        payload.event.eventType,
        payload,
        payload.event.eventId,
        formatReadableLine(
          payload.event.eventTimestamp,
          payload.event.agentId,
          payload.event.source,
          payload.event.eventType,
          payload.event.message
        )
      );
    },
  });

  const keepalive = setInterval(() => {
    if (!reply.raw.destroyed && !reply.raw.writableEnded && format === 'sse') {
      reply.raw.write(': keepalive\n\n');
    }
  }, env.REALTIME_HEARTBEAT_INTERVAL_MS);
  keepalive.unref();

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    activeCleanups.delete(cleanup);
    clearInterval(keepalive);
    unsubscribe();
    if (!reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.end();
    }
  };

  activeCleanups.add(cleanup);
  req.raw.on('close', cleanup);
  req.raw.on('error', cleanup);
}

export const realtimeRoutes: FastifyPluginAsync = async (fastify) => {
  const activeCleanups = new Set<() => void>();

  fastify.addHook('onClose', async () => {
    for (const cleanup of Array.from(activeCleanups)) {
      cleanup();
    }
  });

  fastify.addHook('preHandler', requireUserContext);

  // Subscribe to a specific agent execution's real-time events via SSE
  fastify.get<{
    Params: { agentId: string };
    Querystring: { lastEventId?: string; format?: string };
  }>(
    '/api/v1/agents/:agentId/stream',
    {
      schema: {
        description: 'Subscribe to real-time processed events for a specific agent via SSE',
        tags: ['Realtime'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const { agentId } = req.params;
      const session = await agentsRepository.findSessionByAgentId(agentId);
      if (!session) {
        throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
      }
      assertUserCanAccessSession(req.userContext, session);

      const lastEventId =
        (typeof req.headers['last-event-id'] === 'string' && req.headers['last-event-id']) ||
        req.query.lastEventId;

      setupSseStream(req, reply, activeCleanups, {
        agentId,
        userId: req.userContext?.role === 'admin' ? undefined : req.userContext?.userId,
        lastEventId,
        format: req.query.format === 'text' ? 'text' : 'sse',
      });
    }
  );

  // Live logs stream with historical backfill + live updates (SSE or ?format=text)
  fastify.get<{
    Params: { agentId: string };
    Querystring: { format?: string };
  }>(
    '/api/v1/agents/:agentId/logs/stream',
    {
      schema: {
        description:
          'Stream historical + live execution logs and actions for a specific agent (SSE or plain text)',
        tags: ['Realtime'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const { agentId } = req.params;
      const session = await agentsRepository.findSessionByAgentId(agentId);
      if (!session) {
        throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
      }
      assertUserCanAccessSession(req.userContext, session);

      const historicalEvents = await agentsRepository.getAllEventsForTimeline(agentId);

      setupSseStream(req, reply, activeCleanups, {
        agentId,
        userId: req.userContext?.role === 'admin' ? undefined : req.userContext?.userId,
        format: req.query.format === 'text' ? 'text' : 'sse',
        historicalEvents,
      });
    }
  );

  // Subscribe to all authorized events for the authenticated user via SSE (or ?format=text)
  fastify.get<{ Querystring: { format?: string } }>(
    '/api/v1/stream',
    {
      schema: {
        description: 'Subscribe to real-time events across all authorized agent executions via SSE',
        tags: ['Realtime'],
      },
    },
    async (req, reply) => {
      setupSseStream(req, reply, activeCleanups, {
        userId: req.userContext?.role === 'admin' ? undefined : req.userContext?.userId,
        format: req.query.format === 'text' ? 'text' : 'sse',
      });
    }
  );
};
