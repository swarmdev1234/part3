import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { AuthenticationError, AuthorizationError } from '../errors/app-error.js';
import type { AgentSessionDoc } from '../../infrastructure/mongodb/models.js';

export interface AuthenticatedUserContext {
  userId: string;
  role: 'user' | 'admin';
  source: 'bff' | 'dev-mock';
}

declare module 'fastify' {
  interface FastifyRequest {
    serviceAuth?: {
      type: 'internal-ingestion' | 'bff';
      scopedAgentId?: string;
    };
    userContext?: AuthenticatedUserContext;
  }
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractBearerOrServiceToken(req: FastifyRequest): string | null {
  const serviceHeader = req.headers['x-service-token'];
  if (typeof serviceHeader === 'string' && serviceHeader.trim()) {
    return serviceHeader.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  // Optional query token fallback specifically for browser EventSource SSE connections
  const query = req.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.trim()) {
    return query.token.trim();
  }

  return null;
}

/**
 * Authenticates internal callers (swarmdev-aol & agent-worker) submitting events.
 */
export async function requireInternalServiceAuth(
  req: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const token = extractBearerOrServiceToken(req);
  if (!token || !timingSafeMatch(token, env.MONITORING_SERVICE_AUTH_SECRET)) {
    throw new AuthenticationError('Invalid or missing internal monitoring service token');
  }

  const scopedAgentIdHeader = req.headers['x-agent-id'];
  const scopedAgentId =
    typeof scopedAgentIdHeader === 'string' && scopedAgentIdHeader.trim()
      ? scopedAgentIdHeader.trim()
      : undefined;

  if (scopedAgentId && req.body && typeof req.body === 'object') {
    const bodyAgentId = (req.body as Record<string, unknown>).agentId;
    if (typeof bodyAgentId === 'string' && bodyAgentId !== scopedAgentId) {
      throw new AuthorizationError(
        `Caller scoped to agent ${scopedAgentId} cannot emit events for ${bodyAgentId}`
      );
    }
  }

  req.serviceAuth = {
    type: 'internal-ingestion',
    scopedAgentId,
  };
}

/**
 * Authenticates user-facing read and SSE requests forwarded by the BFF (`swarmdev-app`).
 */
export async function requireUserContext(
  req: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const token = extractBearerOrServiceToken(req);

  if (!token && env.DEV_AUTH_MOCK_MODE && env.NODE_ENV !== 'production') {
    const query = req.query as Record<string, unknown> | undefined;
    const mockUserId =
      (typeof req.headers['x-user-id'] === 'string' && req.headers['x-user-id'].trim()) ||
      (query && typeof query.userId === 'string' && query.userId.trim()) ||
      'dev_user';
    req.userContext = {
      userId: mockUserId,
      role: 'admin',
      source: 'dev-mock',
    };
    return;
  }

  if (!token || !timingSafeMatch(token, env.BFF_SERVICE_TOKEN)) {
    throw new AuthenticationError('Missing or invalid BFF service authentication token');
  }

  const query = req.query as Record<string, unknown> | undefined;
  const userIdHeader =
    (typeof req.headers['x-user-id'] === 'string' && req.headers['x-user-id'].trim()) ||
    (query && typeof query.userId === 'string' && query.userId.trim()) ||
    '';

  if (!userIdHeader) {
    throw new AuthenticationError('Missing X-User-Id header for user-scoped monitoring request');
  }

  const roleHeader = req.headers['x-user-role'];
  const role = roleHeader === 'admin' ? 'admin' : 'user';

  req.serviceAuth = { type: 'bff' };
  req.userContext = {
    userId: userIdHeader,
    role,
    source: 'bff',
  };
}

export function assertUserCanAccessSession(
  user: AuthenticatedUserContext | undefined,
  session: AgentSessionDoc
): void {
  if (!user) {
    throw new AuthenticationError('User context is required');
  }
  if (user.role === 'admin') {
    return;
  }
  if (session.userId && session.userId !== user.userId) {
    throw new AuthorizationError(`User ${user.userId} is not authorized to access agent ${session.agentId}`);
  }
}
