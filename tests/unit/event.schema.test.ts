import { describe, it, expect } from 'vitest';
import { normalizeMonitoringEvent } from '../../src/modules/events/events.schema.js';

describe('Monitoring Event Schema & Discriminated Union', () => {
  it('validates and normalizes standard metadata events', () => {
    const ev = normalizeMonitoringEvent({
      eventId: 'evt_1',
      schemaVersion: 1,
      eventType: 'AGENT_PROGRESS',
      agentId: 'agent_1',
      timestamp: '2026-12-11T00:00:00.000Z',
      source: 'agent-worker',
      severity: 'info',
      message: 'Running tests',
      metadata: { progress: 65, stage: 'TESTING' },
    });

    expect(ev.eventType).toBe('AGENT_PROGRESS');
    expect(ev.metadata.progress).toBe(65);
    expect(ev.source).toBe('agent-worker');
  });

  it('supports payload compatibility alias from swarmdev-aol', () => {
    const ev = normalizeMonitoringEvent({
      eventId: 'evt_2',
      schemaVersion: 1,
      eventType: 'PULL_REQUEST_CREATED',
      agentId: 'agent_2',
      executionId: 'exec_2',
      correlationId: 'corr_2',
      timestamp: '2026-12-11T00:01:00.000Z',
      source: 'agent-worker',
      severity: 'info',
      message: 'Created PR #12',
      payload: {
        pullRequestNumber: 12,
        pullRequestUrl: 'https://github.com/example/repo/pull/12',
      },
    });

    expect(ev.metadata.pullRequestNumber).toBe(12);
    expect(ev.metadata.pullRequestUrl).toBe('https://github.com/example/repo/pull/12');
  });

  it('rejects unknown eventType values', () => {
    expect(() =>
      normalizeMonitoringEvent({
        eventId: 'evt_bad',
        schemaVersion: 1,
        eventType: 'UNKNOWN_EVENT',
        agentId: 'agent_1',
        timestamp: '2026-12-11T00:00:00.000Z',
        source: 'aol',
        severity: 'info',
        message: 'Bad',
      })
    ).toThrow();
  });

  it('rejects invalid progress bounds in AGENT_PROGRESS', () => {
    expect(() =>
      normalizeMonitoringEvent({
        eventId: 'evt_bad_progress',
        schemaVersion: 1,
        eventType: 'AGENT_PROGRESS',
        agentId: 'agent_1',
        timestamp: '2026-12-11T00:00:00.000Z',
        source: 'agent-worker',
        severity: 'info',
        message: 'Out of range',
        metadata: { progress: 150 },
      })
    ).toThrow();
  });
});
