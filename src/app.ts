import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { env } from './config/env.js';
import { loggerOptions } from './shared/logger/logger.js';
import { fastifyErrorHandler } from './shared/errors/app-error.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { eventsRoutes } from './modules/events/events.routes.js';
import { agentsRoutes } from './modules/agents/agents.routes.js';
import { logsRoutes } from './modules/logs/logs.routes.js';
import { realtimeRoutes } from './modules/realtime/realtime.server.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions,
    requestIdHeader: 'x-correlation-id',
    bodyLimit: env.EVENT_MAX_PAYLOAD_BYTES,
  });

  app.setErrorHandler(fastifyErrorHandler);

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
    credentials: true,
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    allowList: ['127.0.0.1', '::1', 'localhost'],
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'SwarmDev Monitoring Service API',
        description:
          'Event ingestion, BullMQ async processing, agent lifecycle summaries, logs, timelines, heartbeat health, and SSE real-time streams.',
        version: '1.0.0',
      },
      tags: [
        { name: 'Health', description: 'Liveness, readiness, and operational metrics' },
        { name: 'Ingestion', description: 'Internal event ingestion endpoints for AOL and Agent Workers' },
        { name: 'Agents', description: 'Agent execution summaries, events, timelines, and heartbeat health' },
        { name: 'Logs', description: 'Paginated execution logs' },
        { name: 'Realtime', description: 'Server-Sent Events (SSE) live monitoring streams' },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  await app.register(healthRoutes);
  await app.register(eventsRoutes);
  await app.register(agentsRoutes);
  await app.register(logsRoutes);
  await app.register(realtimeRoutes);

  return app;
}
