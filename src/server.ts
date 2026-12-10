import { env } from './config/env.js';
import { logger } from './shared/logger/logger.js';
import { connectMongoDB, closeMongoDB } from './infrastructure/mongodb/connection.js';
import { ensureMongoIndexes } from './infrastructure/mongodb/indexes.js';
import { closeRedisClient, getRedisClient } from './infrastructure/redis/connection.js';
import { closeEventQueues } from './infrastructure/queues/event.queue.js';
import { eventWorker } from './infrastructure/queues/event.worker.js';
import { heartbeatMonitor } from './modules/agents/heartbeat.monitor.js';
import { aolLogTailer } from './modules/logs/aol-log-tailer.js';
import { realtimePublisher } from './modules/realtime/realtime.publisher.js';
import { realtimeSubscriber } from './modules/realtime/realtime.subscriber.js';
import { buildApp } from './app.js';

async function bootstrap(): Promise<void> {
  logger.info(
    { environment: env.NODE_ENV, serviceMode: env.SERVICE_MODE, port: env.PORT },
    'Starting SwarmDev Monitoring Service...'
  );

  await connectMongoDB();
  await ensureMongoIndexes();

  const redis = getRedisClient();
  if (redis.status === 'wait') {
    await redis.connect();
  }

  let app: Awaited<ReturnType<typeof buildApp>> | null = null;

  if (env.SERVICE_MODE === 'all' || env.SERVICE_MODE === 'worker') {
    await eventWorker.start();
    heartbeatMonitor.start();
    aolLogTailer.start();
  }

  if (env.SERVICE_MODE === 'all' || env.SERVICE_MODE === 'api') {
    await realtimeSubscriber.start();
    app = await buildApp();
    await app.listen({ port: env.PORT, host: env.HOST });
    logger.info(`SwarmDev Monitoring API listening at http://${env.HOST}:${env.PORT}`);
    logger.info(`OpenAPI docs available at http://${env.HOST}:${env.PORT}/docs`);
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Received shutdown signal; closing Monitoring Service...');
    aolLogTailer.stop();
    heartbeatMonitor.stop();

    if (app) {
      await app.close();
    }
    await realtimeSubscriber.stop();
    await eventWorker.stop();
    await closeEventQueues();
    await realtimePublisher.close();
    await closeRedisClient();
    await closeMongoDB();

    logger.info('SwarmDev Monitoring Service shut down cleanly');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Fatal error during SwarmDev Monitoring Service startup');
  process.exit(1);
});
