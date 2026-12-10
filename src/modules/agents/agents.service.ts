import { env } from '../../config/env.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import {
  assertUserCanAccessSession,
  type AuthenticatedUserContext,
} from '../../shared/auth/auth.middleware.js';
import { agentsRepository } from './agents.repository.js';
import { evaluateAgentHealth, toTimelineEntry } from './agents.state.js';
import type {
  AgentHealthStatus,
  AgentListFilters,
  AgentTimelineEntry,
} from './agents.types.js';
import type { AgentSessionDoc } from '../../infrastructure/mongodb/models.js';

export class AgentsService {
  public async listAgents(
    filters: AgentListFilters,
    user?: AuthenticatedUserContext
  ) {
    const scopedFilters: AgentListFilters = {
      ...filters,
      ...(user && user.role !== 'admin' ? { userId: user.userId } : {}),
    };

    const result = await agentsRepository.listSessions(scopedFilters);
    return {
      agents: result.items.map((session) => ({
        ...session,
        health: evaluateAgentHealth(session, env.HEARTBEAT_TIMEOUT_SECONDS),
      })),
      pagination: result.pagination,
    };
  }

  public async getAgentSummary(
    agentId: string,
    user?: AuthenticatedUserContext
  ): Promise<AgentSessionDoc & { health: AgentHealthStatus }> {
    const session = await agentsRepository.findSessionByAgentId(agentId);
    if (!session) {
      throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
    }
    assertUserCanAccessSession(user, session);

    return {
      ...session,
      health: evaluateAgentHealth(session, env.HEARTBEAT_TIMEOUT_SECONDS),
    };
  }

  public async getAgentEvents(
    agentId: string,
    opts: { page: number; limit: number; eventType?: string; severity?: string; after?: string },
    user?: AuthenticatedUserContext
  ) {
    const session = await agentsRepository.findSessionByAgentId(agentId);
    if (!session) {
      throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
    }
    assertUserCanAccessSession(user, session);

    const result = await agentsRepository.listEventsForAgent(agentId, opts);
    return {
      agentId,
      events: result.items,
      pagination: result.pagination,
    };
  }

  public async getAgentTimeline(
    agentId: string,
    user?: AuthenticatedUserContext
  ): Promise<{ agentId: string; currentStatus: string; timeline: AgentTimelineEntry[] }> {
    const session = await agentsRepository.findSessionByAgentId(agentId);
    if (!session) {
      throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
    }
    assertUserCanAccessSession(user, session);

    const events = await agentsRepository.getAllEventsForTimeline(agentId);
    return {
      agentId,
      currentStatus: session.currentStatus,
      timeline: events.map(toTimelineEntry),
    };
  }

  public async getAgentHealth(
    agentId: string,
    user?: AuthenticatedUserContext
  ): Promise<AgentHealthStatus> {
    const session = await agentsRepository.findSessionByAgentId(agentId);
    if (!session) {
      throw new NotFoundError(`Agent monitoring session not found: ${agentId}`);
    }
    assertUserCanAccessSession(user, session);

    return evaluateAgentHealth(session, env.HEARTBEAT_TIMEOUT_SECONDS);
  }
}

export const agentsService = new AgentsService();
