import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireUserContext } from '../../shared/auth/auth.middleware.js';
import { agentsService } from './agents.service.js';

const listAgentsQuerySchema = z.object({
  status: z
    .enum([
      'CREATED',
      'QUEUED',
      'PROVISIONING',
      'STARTING',
      'RUNNING',
      'COMPLETED',
      'FAILED',
      'CANCELLED',
      'TIMED_OUT',
    ])
    .optional(),
  repositoryId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const listEventsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  eventType: z.string().min(1).optional(),
  severity: z.enum(['debug', 'info', 'warn', 'error']).optional(),
  after: z.string().datetime({ offset: true }).optional(),
});

export const agentsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', requireUserContext);

  fastify.get(
    '/api/v1/agents',
    {
      schema: {
        description: 'List monitored agent executions with filters and pagination',
        tags: ['Agents'],
        querystring: {
          type: 'object',
          properties: {
            status: { type: 'string' },
            repositoryId: { type: 'string' },
            taskId: { type: 'string' },
            projectId: { type: 'string' },
            from: { type: 'string' },
            to: { type: 'string' },
            page: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (req, reply) => {
      const filters = listAgentsQuerySchema.parse(req.query);
      const data = await agentsService.listAgents(filters, req.userContext);
      return reply.code(200).send(data);
    }
  );

  fastify.get<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId',
    {
      schema: {
        description: 'Get monitoring summary and health for a specific agent execution',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const summary = await agentsService.getAgentSummary(req.params.agentId, req.userContext);
      return reply.code(200).send({ agent: summary });
    }
  );

  fastify.get<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId/events',
    {
      schema: {
        description: 'Get paginated chronological event history for an agent execution',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const opts = listEventsQuerySchema.parse(req.query);
      const result = await agentsService.getAgentEvents(req.params.agentId, opts, req.userContext);
      return reply.code(200).send(result);
    }
  );

  fastify.get<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId/timeline',
    {
      schema: {
        description: 'Get structured execution timeline suitable for frontend rendering',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const timeline = await agentsService.getAgentTimeline(req.params.agentId, req.userContext);
      return reply.code(200).send(timeline);
    }
  );

  fastify.get<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId/health',
    {
      schema: {
        description: 'Get heartbeat health and stale detection status for an agent execution',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: { agentId: { type: 'string' } },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const health = await agentsService.getAgentHealth(req.params.agentId, req.userContext);
      return reply.code(200).send({ health });
    }
  );
};
