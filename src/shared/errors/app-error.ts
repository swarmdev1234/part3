import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTHENTICATION_ERROR'
  | 'AUTHORIZATION_ERROR'
  | 'RESOURCE_NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMIT_EXCEEDED'
  | 'QUEUE_ERROR'
  | 'DATABASE_ERROR'
  | 'INTERNAL_SERVER_ERROR';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: unknown;

  constructor(code: ErrorCode, message: string, statusCode = 500, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
    this.name = 'ValidationError';
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super('AUTHENTICATION_ERROR', message, 401);
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'Forbidden') {
    super('AUTHORIZATION_ERROR', message, 403);
    this.name = 'AuthorizationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super('RESOURCE_NOT_FOUND', message, 404);
    this.name = 'NotFoundError';
  }
}

export function fastifyErrorHandler(
  error: FastifyError | AppError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply
): void {
  const correlationId = (request.headers['x-correlation-id'] as string | undefined) ?? request.id;

  if (error instanceof AppError) {
    request.log.warn({ code: error.code, statusCode: error.statusCode }, error.message);
    void reply.code(error.statusCode).send({
      statusCode: error.statusCode,
      error: error.name,
      code: error.code,
      message: error.message,
      correlationId,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
    return;
  }

  if (error instanceof ZodError) {
    void reply.code(400).send({
      statusCode: 400,
      error: 'ValidationError',
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      correlationId,
      details: error.issues,
    });
    return;
  }

  const fastifyErr = error as FastifyError;
  if (fastifyErr.statusCode === 413 || fastifyErr.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    void reply.code(413).send({
      statusCode: 413,
      error: 'PayloadTooLarge',
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Event payload exceeds maximum allowed size',
      correlationId,
    });
    return;
  }

  if (fastifyErr.validation) {
    void reply.code(400).send({
      statusCode: 400,
      error: 'ValidationError',
      code: 'VALIDATION_ERROR',
      message: fastifyErr.message || 'Invalid request',
      correlationId,
      details: fastifyErr.validation,
    });
    return;
  }

  const statusCode = fastifyErr.statusCode && fastifyErr.statusCode >= 400 ? fastifyErr.statusCode : 500;
  request.log.error({ err: error, statusCode }, 'Unhandled error');
  void reply.code(statusCode).send({
    statusCode,
    error: statusCode >= 500 ? 'InternalServerError' : 'RequestError',
    code: statusCode === 429 ? 'RATE_LIMIT_EXCEEDED' : 'INTERNAL_SERVER_ERROR',
    message: statusCode >= 500 ? 'Internal server error' : error.message,
    correlationId,
  });
}
