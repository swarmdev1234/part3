import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { requireInternalServiceAuth } from '../../shared/auth/auth.middleware.js';
import { eventsService } from './events.service.js';

export const eventsRoutes: FastifyPluginAsync = async (fastify) => {
  const ingestHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const ack = await eventsService.ingestEvent(req.body);
    return reply.code(202).send(ack);
  };

  const routeOptions = {
    preHandler: [requireInternalServiceAuth],
    bodyLimit: env.EVENT_MAX_PAYLOAD_BYTES,
    schema: {
      description: 'Ingest a monitoring event from AOL or an Agent Worker into the BullMQ pipeline',
      tags: ['Ingestion'],
      headers: {
        type: 'object',
        properties: {
          authorization: { type: 'string', description: 'Bearer <MONITORING_SERVICE_AUTH_SECRET>' },
          'x-service-token': { type: 'string', description: 'Shared internal service token' },
          'x-agent-id': { type: 'string', description: 'Optional scoped agent ID for worker requests' },
        },
      },
      response: {
        202: {
          type: 'object',
          properties: {
            accepted: { type: 'boolean' },
            status: { type: 'string' },
            eventId: { type: 'string' },
            agentId: { type: 'string' },
            jobId: { type: 'string' },
            ingestedAt: { type: 'string' },
          },
        },
      },
    },
  };

  // Primary ingestion endpoint
  fastify.post('/internal/v1/events', routeOptions, ingestHandler);

  // Compatibility alias used as fallback by swarmdev-aol & agent-worker
  fastify.post('/internal/v1/agents/events', routeOptions, ingestHandler);
};
