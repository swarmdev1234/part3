import { Worker, type Job } from 'bullmq';
import { env } from '../../config/env.js';
import { getBullMQConnectionOptions } from '../redis/connection.js';
import { getEventDeadLetterQueue } from './event.queue.js';
import {
  eventsProcessor,
  type QueuedEventJobPayload,
} from '../../modules/events/events.processor.js';
import { agentsRepository } from '../../modules/agents/agents.repository.js';
import { logger } from '../../shared/logger/logger.js';

export class EventWorker {
  private worker: Worker<QueuedEventJobPayload> | null = null;
  private running = false;

  public async start(): Promise<void> {
    if (this.running) return;

    this.worker = new Worker<QueuedEventJobPayload>(
      env.EVENT_QUEUE_NAME,
      async (job: Job<QueuedEventJobPayload>) => {
        return eventsProcessor.process(job.data);
      },
      {
        connection: getBullMQConnectionOptions(),
        prefix: env.REDIS_QUEUE_PREFIX,
        concurrency: env.EVENT_WORKER_CONCURRENCY,
      }
    );

    this.worker.on('completed', (job) => {
      logger.debug({ jobId: job.id, eventType: job.name }, 'Monitoring event job completed');
    });

    this.worker.on('failed', async (job, err) => {
      const maxAttempts = job?.opts?.attempts ?? env.QUEUE_RETRY_ATTEMPTS;
      const attemptsMade = job?.attemptsMade ?? 0;

      logger.error(
        {
          jobId: job?.id,
          eventId: job?.data?.event?.eventId,
          attemptsMade,
          maxAttempts,
          error: err.message,
        },
        'Monitoring event job failed'
      );

      if (job && attemptsMade >= maxAttempts) {
        await this.moveToDeadLetter(job.data, err.message, attemptsMade);
      }
    });

    this.worker.on('error', (err) => {
      logger.warn({ error: err.message }, 'BullMQ event worker error');
    });

    this.running = true;
    logger.info(
      { queue: env.EVENT_QUEUE_NAME, concurrency: env.EVENT_WORKER_CONCURRENCY },
      'BullMQ monitoring event worker started'
    );
  }

  private async moveToDeadLetter(
    payload: QueuedEventJobPayload,
    errorMessage: string,
    attemptsMade: number
  ): Promise<void> {
    try {
      await getEventDeadLetterQueue().add('DEAD_LETTER_EVENT', {
        ...payload,
        failureReason: errorMessage,
      });
    } catch (dlqErr) {
      logger.error({ dlqErr }, 'Failed to push failed job to Redis DLQ');
    }

    try {
      await agentsRepository.recordDeadLetter({
        eventId: payload?.event?.eventId,
        agentId: payload?.event?.agentId,
        rawPayload: payload,
        errorMessage,
        attemptsMade,
        failedAt: new Date().toISOString(),
      });
    } catch (dbErr) {
      logger.error({ dbErr }, 'Failed to persist dead-letter event record in MongoDB');
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async stop(): Promise<void> {
    if (!this.worker) return;
    await this.worker.close();
    this.worker = null;
    this.running = false;
    logger.info('BullMQ monitoring event worker stopped');
  }
}

export const eventWorker = new EventWorker();
