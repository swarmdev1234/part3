import { Queue, type JobsOptions } from 'bullmq';
import { env } from '../../config/env.js';
import { getBullMQConnectionOptions } from '../redis/connection.js';
import type { QueuedEventJobPayload } from '../../modules/events/events.processor.js';
import { AppError } from '../../shared/errors/app-error.js';

export interface EventQueueLike {
  enqueue(payload: QueuedEventJobPayload): Promise<{ jobId: string }>;
  close(): Promise<void>;
}

let mainQueue: Queue<QueuedEventJobPayload> | null = null;
let dlqQueue: Queue<QueuedEventJobPayload & { failureReason: string }> | null = null;
let customQueueAdapter: EventQueueLike | null = null;

export function getEventQueue(): Queue<QueuedEventJobPayload> {
  if (!mainQueue) {
    mainQueue = new Queue<QueuedEventJobPayload>(env.EVENT_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: env.REDIS_QUEUE_PREFIX,
      defaultJobOptions: {
        attempts: env.QUEUE_RETRY_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: env.QUEUE_BACKOFF_DELAY_MS,
        },
        removeOnComplete: {
          age: 3600 * 24,
          count: 5000,
        },
        removeOnFail: false,
      },
    });
  }
  return mainQueue;
}

export function getEventDeadLetterQueue(): Queue<QueuedEventJobPayload & { failureReason: string }> {
  if (!dlqQueue) {
    dlqQueue = new Queue<QueuedEventJobPayload & { failureReason: string }>(env.EVENT_DLQ_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: env.REDIS_QUEUE_PREFIX,
      defaultJobOptions: {
        removeOnComplete: {
          age: 3600 * 24 * 7,
          count: 10000,
        },
      },
    });
  }
  return dlqQueue;
}

export function setCustomEventQueue(adapter: EventQueueLike | null): void {
  customQueueAdapter = adapter;
}

export async function enqueueMonitoringEvent(
  payload: QueuedEventJobPayload
): Promise<{ jobId: string }> {
  if (customQueueAdapter) {
    return customQueueAdapter.enqueue(payload);
  }

  try {
    const queue = getEventQueue();
    const jobOptions: JobsOptions = {
      jobId: payload.event.eventId,
    };
    const job = await queue.add(payload.event.eventType, payload, jobOptions);
    return { jobId: job.id ?? payload.event.eventId };
  } catch (err) {
    throw new AppError(
      'QUEUE_ERROR',
      `Failed to enqueue event ${payload.event.eventId}: ${err instanceof Error ? err.message : String(err)}`,
      503
    );
  }
}

export async function closeEventQueues(): Promise<void> {
  if (customQueueAdapter) {
    await customQueueAdapter.close();
  }
  if (mainQueue) {
    await mainQueue.close();
    mainQueue = null;
  }
  if (dlqQueue) {
    await dlqQueue.close();
    dlqQueue = null;
  }
}
