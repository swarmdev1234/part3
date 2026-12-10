import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { getBullMQConnectionOptions } from '../../infrastructure/redis/connection.js';
import { logger } from '../../shared/logger/logger.js';
import { localRealtimeBus, type ProcessedRealtimePayload } from './realtime.publisher.js';

export type RealtimeListener = (payload: ProcessedRealtimePayload) => void;

interface SubscriptionEntry {
  id: string;
  agentId?: string;
  userId?: string;
  listener: RealtimeListener;
}

const MAX_TRACKED_REPLAY_AGENTS = 500;

export class RealtimeSubscriber {
  private subClient: Redis | null = null;
  private subscriptions = new Map<string, SubscriptionEntry>();
  private replayBuffers = new Map<string, ProcessedRealtimePayload[]>();
  private started = false;
  private redisEnabled: boolean;
  private localListenerBound = false;

  constructor(redisEnabled: boolean = env.REALTIME_TRANSPORT === 'sse' && env.NODE_ENV !== 'test') {
    this.redisEnabled = redisEnabled;
  }

  public async start(): Promise<void> {
    if (this.started || env.REALTIME_TRANSPORT === 'disabled') return;
    this.started = true;

    if (!this.localListenerBound) {
      localRealtimeBus.on('processed-event', this.handleIncomingPayload);
      this.localListenerBound = true;
    }

    if (!this.redisEnabled) {
      return;
    }

    try {
      this.subClient = new Redis({
        ...getBullMQConnectionOptions(),
        lazyConnect: true,
      });
      await this.subClient.connect();
      await this.subClient.subscribe(env.REALTIME_CHANNEL_PREFIX);
      this.subClient.on('message', (_channel: string, message: string) => {
        try {
          const payload = JSON.parse(message) as ProcessedRealtimePayload;
          this.handleIncomingPayload(payload);
        } catch (err) {
          logger.warn({ err }, 'Failed to parse realtime Pub/Sub message');
        }
      });
      logger.info({ channel: env.REALTIME_CHANNEL_PREFIX }, 'Realtime Redis subscriber active');
    } catch (err) {
      logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'Could not start Redis Pub/Sub subscriber; using in-process bus'
      );
    }
  }

  private handleIncomingPayload = (payload: ProcessedRealtimePayload): void => {
    const agentId = payload.event.agentId;
    this.appendToReplayBuffer(agentId, payload);

    for (const sub of this.subscriptions.values()) {
      if (sub.agentId && sub.agentId !== agentId) {
        continue;
      }
      if (sub.userId && payload.session.userId && payload.session.userId !== sub.userId) {
        continue;
      }
      try {
        sub.listener(payload);
      } catch (err) {
        logger.warn({ err, subId: sub.id }, 'Realtime subscriber callback failed');
      }
    }
  };

  private appendToReplayBuffer(agentId: string, payload: ProcessedRealtimePayload): void {
    let buffer = this.replayBuffers.get(agentId);
    if (!buffer) {
      if (this.replayBuffers.size >= MAX_TRACKED_REPLAY_AGENTS) {
        const oldestKey = this.replayBuffers.keys().next().value;
        if (oldestKey) {
          this.replayBuffers.delete(oldestKey);
        }
      }
      buffer = [];
      this.replayBuffers.set(agentId, buffer);
    }

    buffer.push(payload);
    const maxBuffer = env.REALTIME_REPLAY_BUFFER_SIZE;
    if (buffer.length > maxBuffer) {
      buffer.splice(0, buffer.length - maxBuffer);
    }
  }

  public getReplayEvents(agentId: string, lastEventId?: string): ProcessedRealtimePayload[] {
    const buffer = this.replayBuffers.get(agentId);
    if (!buffer || buffer.length === 0) return [];
    if (!lastEventId) return [];

    const idx = buffer.findIndex((item) => item.event.eventId === lastEventId);
    if (idx === -1) {
      return [...buffer];
    }
    return buffer.slice(idx + 1);
  }

  public subscribe(opts: {
    id: string;
    agentId?: string;
    userId?: string;
    listener: RealtimeListener;
  }): () => void {
    this.subscriptions.set(opts.id, opts);
    return () => {
      this.subscriptions.delete(opts.id);
    };
  }

  public getActiveSubscriptionCount(): number {
    return this.subscriptions.size;
  }

  public clearForTests(): void {
    this.subscriptions.clear();
    this.replayBuffers.clear();
  }

  public async stop(): Promise<void> {
    this.subscriptions.clear();
    if (this.localListenerBound) {
      localRealtimeBus.off('processed-event', this.handleIncomingPayload);
      this.localListenerBound = false;
    }
    if (this.subClient) {
      await this.subClient.unsubscribe(env.REALTIME_CHANNEL_PREFIX).catch(() => {});
      await this.subClient.quit().catch(() => {
        this.subClient?.disconnect();
      });
      this.subClient = null;
    }
    this.started = false;
  }
}

export const realtimeSubscriber = new RealtimeSubscriber();
