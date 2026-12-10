import { env } from '../../config/env.js';
import { logger } from '../../shared/logger/logger.js';
import { agentsRepository } from './agents.repository.js';
import { evaluateAgentHealth } from './agents.state.js';

export class HeartbeatMonitor {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(intervalMs: number = env.HEARTBEAT_CHECK_INTERVAL_MS): void {
    if (this.running) return;
    this.running = true;

    this.timer = setInterval(() => {
      void this.checkStaleAgents();
    }, intervalMs);
    this.timer.unref();

    logger.info(
      {
        heartbeatTimeoutSeconds: env.HEARTBEAT_TIMEOUT_SECONDS,
        checkIntervalMs: intervalMs,
      },
      'Heartbeat stale-agent monitor started'
    );
  }

  public async checkStaleAgents(): Promise<string[]> {
    try {
      const overdueSessions = await agentsRepository.findOverdueActiveSessions(
        env.HEARTBEAT_TIMEOUT_SECONDS
      );

      const staleAgentIds: string[] = [];
      for (const session of overdueSessions) {
        const health = evaluateAgentHealth(session, env.HEARTBEAT_TIMEOUT_SECONDS);
        if (health.isStale) {
          staleAgentIds.push(session.agentId);
          logger.warn(
            {
              agentId: session.agentId,
              currentStatus: session.currentStatus,
              lastHeartbeatAt: health.lastHeartbeatAt,
              secondsSinceLastHeartbeat: health.secondsSinceLastHeartbeat,
              heartbeatTimeoutSeconds: health.heartbeatTimeoutSeconds,
            },
            'Agent heartbeat overdue; marking session stale in monitoring health view'
          );
        }
      }
      return staleAgentIds;
    } catch (err) {
      logger.warn(
        { error: err instanceof Error ? err.message : String(err) },
        'Failed to evaluate stale agent heartbeats'
      );
      return [];
    }
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
  }
}

export const heartbeatMonitor = new HeartbeatMonitor();
