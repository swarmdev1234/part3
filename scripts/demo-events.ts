import { pathToFileURL } from 'node:url';

export interface DemoEventInput {
  eventId: string;
  schemaVersion: 1;
  eventType: string;
  agentId: string;
  executionId: string;
  correlationId: string;
  taskId: string;
  repositoryId: string;
  installationId: number;
  userId: string;
  timestamp: string;
  source: 'aol' | 'agent-worker';
  severity: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  metadata: Record<string, unknown>;
}

export function buildDemoScenarioEvents(opts: {
  scenario?: 'success' | 'failure';
  agentId?: string;
  userId?: string;
  repositoryId?: string;
  taskId?: string;
}): DemoEventInput[] {
  const scenario = opts.scenario ?? 'success';
  const suffix = Date.now();
  const agentId = opts.agentId ?? `agent_demo_${suffix}`;
  const executionId = `exec_demo_${suffix}`;
  const correlationId = `corr_demo_${suffix}`;
  const taskId = opts.taskId ?? 'task_demo_42';
  const repositoryId = opts.repositoryId ?? 'repo_demo_1';
  const installationId = 191307;
  const userId = opts.userId ?? 'user_demo_1';

  const baseTime = Date.now();
  const ts = (offsetMs: number) => new Date(baseTime + offsetMs).toISOString();
  const ev = (
    idx: number,
    offsetMs: number,
    eventType: string,
    source: 'aol' | 'agent-worker',
    severity: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    metadata: Record<string, unknown> = {}
  ): DemoEventInput => ({
    eventId: `evt_${agentId}_${idx}`,
    schemaVersion: 1,
    eventType,
    agentId,
    executionId,
    correlationId,
    taskId,
    repositoryId,
    installationId,
    userId,
    timestamp: ts(offsetMs),
    source,
    severity,
    message,
    metadata,
  });

  const sharedPrefix: DemoEventInput[] = [
    ev(1, 0, 'AGENT_CREATED', 'aol', 'info', 'Agent execution created in AOL', {
      commandId: `cmd_${suffix}`,
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
    }),
    ev(2, 100, 'AGENT_QUEUED', 'aol', 'info', 'Agent execution queued for admission', {
      queueName: 'agent.commands.v1',
      position: 1,
    }),
    ev(3, 200, 'AGENT_PROVISIONING', 'aol', 'info', 'Provisioning isolated Kubernetes Job', {
      namespace: 'swarmdev-agents',
      jobName: `swarmdev-agent-${executionId}`,
    }),
    ev(4, 300, 'AGENT_STARTING', 'aol', 'info', 'Kubernetes Job submitted and pod starting', {
      jobName: `swarmdev-agent-${executionId}`,
    }),
    ev(5, 400, 'AGENT_STARTED', 'aol', 'info', 'Agent Worker container is active and running', {
      podName: `swarmdev-agent-${executionId}-pod`,
    }),
    ev(6, 500, 'REPOSITORY_CLONED', 'agent-worker', 'info', 'Cloned target repository', {
      repoFullName: 'example-org/sample-repo',
      branch: 'main',
    }),
    ev(7, 600, 'BRANCH_CREATED', 'agent-worker', 'info', 'Created feature branch', {
      baseBranch: 'main',
      targetBranch: `swarmdev/${agentId}`,
    }),
    ev(8, 700, 'AGENT_PROGRESS', 'agent-worker', 'info', 'Analyzing codebase and planning fix', {
      progress: 35,
      stage: 'ANALYZING',
    }),
    ev(9, 800, 'AGENT_LOG', 'agent-worker', 'info', 'Updated auth middleware token expiry check', {
      stream: 'stdout',
      line: 'Patched src/middleware/auth.ts and added unit tests',
    }),
    ev(10, 900, 'AGENT_HEARTBEAT', 'agent-worker', 'debug', 'Worker heartbeat', {
      uptimeSeconds: 12,
      memoryUsageMb: 128,
    }),
  ];

  if (scenario === 'failure') {
    return [
      ...sharedPrefix,
      ev(11, 1000, 'AGENT_LOG', 'agent-worker', 'error', 'Test suite execution failed', {
        stream: 'stderr',
        line: 'FAIL tests/auth.test.ts: Expected 401, received 500',
      }),
      ev(12, 1100, 'AGENT_ERROR', 'agent-worker', 'error', 'Unit test suite failed with exit code 1', {
        error: 'Unit test suite failed with exit code 1',
        code: 'TEST_FAILURE',
      }),
      ev(13, 1200, 'AGENT_FAILED', 'aol', 'error', 'Agent execution failed during verification', {
        error: 'Unit test suite failed with exit code 1',
        failureCode: 'CODING_AGENT_FAILED',
        exitCode: 1,
      }),
    ];
  }

  return [
    ...sharedPrefix,
    ev(11, 1000, 'AGENT_PROGRESS', 'agent-worker', 'info', 'Running automated test suite', {
      progress: 75,
      stage: 'TESTING',
    }),
    ev(12, 1100, 'CODE_CHANGES_COMMITTED', 'agent-worker', 'info', 'Committed code changes', {
      commitSha: '9f837782f132714506b3a0f3ff125300aa4b',
      modifiedFiles: ['src/middleware/auth.ts', 'tests/auth.test.ts'],
    }),
    ev(13, 1200, 'PULL_REQUEST_CREATED', 'agent-worker', 'info', 'Created Pull Request #15', {
      pullRequestNumber: 15,
      pullRequestUrl: 'https://github.com/example-org/sample-repo/pull/15',
      targetBranch: `swarmdev/${agentId}`,
    }),
    ev(14, 1300, 'AGENT_COMPLETED', 'aol', 'info', 'Agent execution completed successfully', {
      summary: 'Fixed token expiry edge case and verified unit tests',
      pullRequestNumber: 15,
      pullRequestUrl: 'https://github.com/example-org/sample-repo/pull/15',
      branchName: `swarmdev/${agentId}`,
      commitSha: '9f837782f132714506b3a0f3ff125300aa4b',
      durationMs: 1300,
    }),
  ];
}

async function runCli(): Promise<void> {
  const baseUrl = (process.env.MONITORING_URL ?? 'http://127.0.0.1:3003').replace(/\/+$/, '');
  const serviceToken =
    process.env.MONITORING_SERVICE_AUTH_SECRET ?? 'dev-monitoring-secret-key-12345';
  const bffToken = process.env.BFF_SERVICE_TOKEN ?? 'swarmdev_bff_internal_token_secret';
  const scenario = process.env.DEMO_SCENARIO === 'failure' ? 'failure' : 'success';

  const events = buildDemoScenarioEvents({ scenario });
  const agentId = events[0].agentId;
  const userId = events[0].userId;

  console.log(`\n🚀 Sending ${events.length} demo events (${scenario}) for ${agentId} -> ${baseUrl}`);

  for (const event of events) {
    const res = await fetch(`${baseUrl}/internal/v1/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${serviceToken}`,
      },
      body: JSON.stringify(event),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ingestion failed (${res.status}) for ${event.eventType}: ${text}`);
    }
    const ack = await res.json();
    console.log(`  ✓ [${event.eventType}] accepted (${(ack as { eventId: string }).eventId})`);
    await new Promise((r) => setTimeout(r, 80));
  }

  // Wait briefly for BullMQ worker to finish persisting
  await new Promise((r) => setTimeout(r, 600));

  const summaryRes = await fetch(`${baseUrl}/api/v1/agents/${agentId}`, {
    headers: {
      'X-Service-Token': bffToken,
      'X-User-Id': userId,
    },
  });
  const summary = await summaryRes.json();
  console.log('\n📊 Final Agent Summary:');
  console.log(JSON.stringify(summary, null, 2));
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  runCli().catch((err) => {
    console.error('Demo script failed:', err);
    process.exit(1);
  });
}
