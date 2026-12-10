import { enqueueMonitoringEvent } from '../../infrastructure/queues/event.queue.js';
import { normalizeMonitoringEvent } from './events.schema.js';
import type { MonitoringEvent } from './events.types.js';

export interface IngestEventAck {
  accepted: true;
  status: 'accepted';
  eventId: string;
  agentId: string;
  jobId: string;
  ingestedAt: string;
}

export class EventsService {
  public async ingestEvent(rawPayload: unknown): Promise<IngestEventAck> {
    const event: MonitoringEvent = normalizeMonitoringEvent(rawPayload);
    const ingestedAt = new Date().toISOString();

    const { jobId } = await enqueueMonitoringEvent({
      event,
      ingestedAt,
    });

    return {
      accepted: true,
      status: 'accepted',
      eventId: event.eventId,
      agentId: event.agentId,
      jobId,
      ingestedAt,
    };
  }
}

export const eventsService = new EventsService();
