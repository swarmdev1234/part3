import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { getBullMQConnectionOptions } from '../../infrastructure/redis/connection.js';
import { logger } from '../../shared/logger/logger.js';
import type { AgentEventDoc, AgentSessionDoc } from '../../infrastructure/mongodb/models.js';

export interface ProcessedRealtimePayload {
  event: AgentEventDoc;
  session: AgentSessionDoc;
}

export const localRealtimeBus = new EventEmitter();
localRealtimeBus.setMaxListeners(100);

export class RealtimePublisher {
  private pubClient: Redis | null = null;
  private redisEnabled: boolean;

  constructor(redisEnabled: boolean = env.REALTIME_TRANSPORT === 'sse' && env.NODE_ENV !== 'test') {
    this.redisEnabled = redisEnabled;
  }

  public setRedisEnabled(enabled: boolean): void {
    this.redisEnabled = enabled;
  }

  private getPubClient(): Redis {
    if (!this.pubClient) {
      this.pubClient = new Redis({
        ...getBullMQConnectionOptions(),
        lazyConnect: true,
      });
    }
    return this.pubClient;
  }

  public async publishProcessedEvent(payload: ProcessedRealtimePayload): Promise<void> {
    if (env.REALTIME_TRANSPORT === 'disabled') {
      return;
    }

    if (!this.redisEnabled) {
      localRealtimeBus.emit('processed-event', payload);
      return;
    }

    try {
      const client = this.getPubClient();
      if (client.status === 'wait') {
        await client.connect();
      }
      await client.publish(env.REALTIME_CHANNEL_PREFIX, JSON.stringify(payload));
    } catch (err) {
      logger.warn(
        { error: err instanceof Error ? err.message : String(err), eventId: payload.event.eventId },
        'Redis Pub/Sub publish failed; falling back to local bus'
      );
      localRealtimeBus.emit('processed-event', payload);
    }
  }

  public async close(): Promise<void> {
    if (this.pubClient) {
      await this.pubClient.quit().catch(() => {
        this.pubClient?.disconnect();
      });
      this.pubClient = null;
    }
  }
}

export const realtimePublisher = new RealtimePublisher();
