import type { FastifyPluginAsync } from 'fastify';
import { env } from '../../config/env.js';
import { checkMongoHealth } from '../../infrastructure/mongodb/connection.js';
import { checkRedisHealth } from '../../infrastructure/redis/connection.js';
import { eventWorker } from '../../infrastructure/queues/event.worker.js';
import { agentsRepository } from '../agents/agents.repository.js';
import { realtimeSubscriber } from '../realtime/realtime.subscriber.js';

export const healthRoutes: FastifyPluginAsync = async (fastify) => {
  // Process liveness
  const livenessHandler = async (_req: unknown, reply: { code: (c: number) => { send: (v: unknown) => unknown } }) => {
    return reply.code(200).send({
      status: 'ok',
      service: 'swarmdev-monitoring',
      mode: env.SERVICE_MODE,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  };

  // Dependency readiness (MongoDB + Redis)
  const readinessHandler = async (_req: unknown, reply: { code: (c: number) => { send: (v: unknown) => unknown } }) => {
    const [mongo, redis] = await Promise.all([checkMongoHealth(), checkRedisHealth()]);
    const allHealthy = mongo.status === 'healthy' && redis.status === 'healthy';

    return reply.code(allHealthy ? 200 : 503).send({
      status: allHealthy ? 'ready' : 'not_ready',
      service: 'swarmdev-monitoring',
      dependencies: {
        mongodb: mongo,
        redis: redis,
      },
      workerRunning: eventWorker.isRunning(),
      activeSseSubscriptions: realtimeSubscriber.getActiveSubscriptionCount(),
      timestamp: new Date().toISOString(),
    });
  };

  fastify.get('/health', { schema: { tags: ['Health'] } }, livenessHandler);
  fastify.get('/health/live', { schema: { tags: ['Health'] } }, livenessHandler);
  fastify.get('/ready', { schema: { tags: ['Health'] } }, readinessHandler);
  fastify.get('/health/ready', { schema: { tags: ['Health'] } }, readinessHandler);

  fastify.get(
    '/metrics',
    {
      schema: {
        description: 'Lightweight operational monitoring metrics',
        tags: ['Health'],
      },
    },
    async (_req, reply) => {
      const dbMetrics = await agentsRepository.getOperationalMetrics();
      return reply.code(200).send({
        service: 'swarmdev-monitoring',
        uptimeSeconds: Math.floor(process.uptime()),
        activeSseSubscriptions: realtimeSubscriber.getActiveSubscriptionCount(),
        ...dbMetrics,
        timestamp: new Date().toISOString(),
      });
    }
  );
};
