import { describe, it, expect } from 'vitest';
import { redactRecord, redactString } from '../../src/shared/utils/redaction.js';
import { normalizeMonitoringEvent } from '../../src/modules/events/events.schema.js';

describe('Secret & Credential Redaction', () => {
  it('redacts sensitive keys and embedded secret patterns', () => {
    const scrubbed = redactRecord({
      token: 'ghs_supersecret123456',
      GITHUB_INSTALLATION_TOKEN: 'ghs_another123456',
      apiKey: 'AIzaSyDummyGoogleKey1234567890',
      nested: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
        safeField: 'PR created successfully',
      },
      commandLog: 'git clone https://x-access-token:ghs_secretToken1234@github.com/org/repo.git',
      pullRequestUrl: 'https://github.com/org/repo/pull/42',
    });

    expect(scrubbed.token).toBe('[REDACTED]');
    expect(scrubbed.GITHUB_INSTALLATION_TOKEN).toBe('[REDACTED]');
    expect(scrubbed.apiKey).toBe('[REDACTED]');
    expect((scrubbed.nested as Record<string, unknown>).authorization).toBe('[REDACTED]');
    expect((scrubbed.nested as Record<string, unknown>).safeField).toBe('PR created successfully');
    expect(scrubbed.commandLog).toBe(
      'git clone https://x-access-token:[REDACTED]@github.com/org/repo.git'
    );
    expect(scrubbed.pullRequestUrl).toBe('https://github.com/org/repo/pull/42');
  });

  it('scrubs secrets inside event message and metadata on normalization', () => {
    const normalized = normalizeMonitoringEvent({
      eventId: 'evt_secret_1',
      schemaVersion: 1,
      eventType: 'AGENT_LOG',
      agentId: 'agent_1',
      timestamp: '2026-12-11T00:00:00.000Z',
      source: 'agent-worker',
      severity: 'info',
      message: redactString('Auth header Bearer abcdef1234567890 and ghs_1234567890abcdef'),
      metadata: {
        line: 'Used key sk-ant-1234567890abcdef12345',
        secretValue: 'top-secret',
      },
    });

    expect(normalized.message).not.toContain('abcdef1234567890');
    expect(normalized.message).not.toContain('ghs_1234567890abcdef');
    expect(normalized.metadata.line).toBe('Used key [REDACTED_API_KEY]');
    expect(normalized.metadata.secretValue).toBe('[REDACTED]');
  });
});
