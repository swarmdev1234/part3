import { describe, it, expect } from 'vitest';
import {
  canTransitionStatus,
  isTerminalStatus,
  mapEventToLifecycleStatus,
} from '../../src/modules/agents/agents.state.js';

describe('Agent Lifecycle State Machine', () => {
  it('allows forward lifecycle progression', () => {
    expect(canTransitionStatus(undefined, 'CREATED')).toBe(true);
    expect(canTransitionStatus('CREATED', 'QUEUED')).toBe(true);
    expect(canTransitionStatus('QUEUED', 'PROVISIONING')).toBe(true);
    expect(canTransitionStatus('PROVISIONING', 'STARTING')).toBe(true);
    expect(canTransitionStatus('STARTING', 'RUNNING')).toBe(true);
    expect(canTransitionStatus('RUNNING', 'COMPLETED')).toBe(true);
  });

  it('prevents regressing from later states or terminal states', () => {
    expect(canTransitionStatus('RUNNING', 'PROVISIONING')).toBe(false);
    expect(canTransitionStatus('STARTING', 'QUEUED')).toBe(false);
    expect(canTransitionStatus('COMPLETED', 'RUNNING')).toBe(false);
    expect(canTransitionStatus('FAILED', 'COMPLETED')).toBe(false);
    expect(canTransitionStatus('CANCELLED', 'STARTING')).toBe(false);
    expect(canTransitionStatus('TIMED_OUT', 'RUNNING')).toBe(false);
  });

  it('maps infrastructure failure events to FAILED', () => {
    expect(mapEventToLifecycleStatus('CREDENTIAL_RETRIEVAL_FAILED')).toBe('FAILED');
    expect(mapEventToLifecycleStatus('JOB_CREATION_FAILED')).toBe('FAILED');
    expect(mapEventToLifecycleStatus('AGENT_TIMED_OUT')).toBe('TIMED_OUT');
    expect(isTerminalStatus('TIMED_OUT')).toBe(true);
    expect(isTerminalStatus('RUNNING')).toBe(false);
  });
});
