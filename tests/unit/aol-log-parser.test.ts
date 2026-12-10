import { describe, it, expect } from 'vitest';
import { parseWorkerPodLogLine } from '../../src/modules/logs/aol-log-tailer.js';

describe('AOL Pod Log Parser', () => {
  it('extracts structured worker progress and PR metadata from Pino JSON lines', () => {
    const prLine = JSON.stringify({
      level: 'INFO',
      time: '2026-12-10T20:17:55.202Z',
      eventType: 'PULL_REQUEST_CREATED',
      message: 'Created Pull Request #12: https://github.com/Moksh333/mystery-message/pull/12',
      msg: '[AGENT PROGRESS] Created Pull Request #12: https://github.com/Moksh333/mystery-message/pull/12',
    });

    const parsed = parseWorkerPodLogLine({
      line: prLine,
      lineNumber: 42,
      executionId: 'exec_1',
      agentId: 'agent_1',
      correlationId: 'corr_1',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.eventId).toBe('podlog_exec_1_42');
    expect(parsed?.eventType).toBe('PULL_REQUEST_CREATED');
    expect(parsed?.metadata.pullRequestNumber).toBe(12);
    expect(parsed?.metadata.pullRequestUrl).toBe(
      'https://github.com/Moksh333/mystery-message/pull/12'
    );
  });

  it('deduplicates redundant [GeminiCodingAgent] prefix lines and keeps tool completion logs', () => {
    const dupLine = JSON.stringify({
      level: 'INFO',
      time: '2026-12-10T20:17:13.095Z',
      stage: 'CODING',
      msg: '[GeminiCodingAgent] Executing tool read_file (README.md)',
    });
    expect(
      parseWorkerPodLogLine({
        line: dupLine,
        lineNumber: 10,
        executionId: 'exec_1',
        agentId: 'agent_1',
      })
    ).toBeNull();

    const toolLine = JSON.stringify({
      level: 'INFO',
      time: '2026-12-10T20:17:13.098Z',
      tool: 'read_file',
      target: 'README.md',
      durationMs: 2,
      msg: 'Tool read_file completed',
    });
    const parsedTool = parseWorkerPodLogLine({
      line: toolLine,
      lineNumber: 11,
      executionId: 'exec_1',
      agentId: 'agent_1',
    });
    expect(parsedTool?.eventType).toBe('AGENT_LOG');
    expect(parsedTool?.message).toBe('Tool read_file completed');
    expect(parsedTool?.metadata.tool).toBe('read_file');
    expect(parsedTool?.metadata.target).toBe('README.md');
  });
});
