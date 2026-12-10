import { describe, it, expect } from 'vitest';
import { evaluateAgentHealth } from '../../src/modules/agents/agents.state.js';

describe('Heartbeat & Stale Agent Detection', () => {
  const now = new Date('2026-12-11T00:05:00.000Z');

  it('reports healthy when recent heartbeat is within timeout', () => {
    const health = evaluateAgentHealth(
      {
        agentId: 'agent_1',
        currentStatus: 'RUNNING',
        lastHeartbeatAt: '2026-12-11T00:04:40.000Z',
        startedAt: '2026-12-11T00:00:00.000Z',
        updatedAt: '2026-12-11T00:04:40.000Z',
      },
      45,
      now
    );

    expect(health.isStale).toBe(false);
    expect(health.healthState).toBe('healthy');
    expect(health.secondsSinceLastHeartbeat).toBe(20);
  });

  it('marks active agent stale when heartbeat exceeds timeout without failing it', () => {
    const health = evaluateAgentHealth(
      {
        agentId: 'agent_2',
        currentStatus: 'RUNNING',
        lastHeartbeatAt: '2026-12-11T00:03:00.000Z',
        startedAt: '2026-12-11T00:00:00.000Z',
        updatedAt: '2026-12-11T00:03:00.000Z',
      },
      45,
      now
    );

    expect(health.isStale).toBe(true);
    expect(health.healthState).toBe('stale');
    expect(health.currentStatus).toBe('RUNNING');
    expect(health.secondsSinceLastHeartbeat).toBe(120);
  });

  it('never marks terminal agents as stale', () => {
    const health = evaluateAgentHealth(
      {
        agentId: 'agent_3',
        currentStatus: 'COMPLETED',
        lastHeartbeatAt: '2026-12-11T00:01:00.000Z',
        startedAt: '2026-12-11T00:00:00.000Z',
        updatedAt: '2026-12-11T00:01:30.000Z',
      },
      45,
      now
    );

    expect(health.isTerminal).toBe(true);
    expect(health.isStale).toBe(false);
    expect(health.healthState).toBe('completed');
  });
});
