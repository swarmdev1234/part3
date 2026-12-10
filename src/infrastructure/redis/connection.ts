import { Redis, type RedisOptions } from 'ioredis';
import { env } from '../../config/env.js';

export function getBullMQConnectionOptions(): RedisOptions {
  return {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,
    tls: env.REDIS_TLS ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

let sharedRedisClient: Redis | null = null;

export function getRedisClient(): Redis {
  if (!sharedRedisClient) {
    sharedRedisClient = new Redis({
      ...getBullMQConnectionOptions(),
      lazyConnect: true,
    });
  }
  return sharedRedisClient;
}

export function setCustomRedisClient(client: Redis): void {
  sharedRedisClient = client;
}

export async function checkRedisHealth(): Promise<{ status: 'healthy' | 'unhealthy'; error?: string }> {
  try {
    const client = getRedisClient();
    if (client.status === 'wait') {
      await client.connect();
    }
    const pong = await client.ping();
    if (pong === 'PONG') {
      return { status: 'healthy' };
    }
    return { status: 'unhealthy', error: `Unexpected PING response: ${pong}` };
  } catch (err) {
    return {
      status: 'unhealthy',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function closeRedisClient(): Promise<void> {
  if (sharedRedisClient) {
    await sharedRedisClient.quit().catch(() => {
      sharedRedisClient?.disconnect();
    });
    sharedRedisClient = null;
  }
}
