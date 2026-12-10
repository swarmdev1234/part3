import { createRequire } from 'node:module';
import pino, { type Logger, type LoggerOptions } from 'pino';
import { env } from '../../config/env.js';

function hasPinoPretty(): boolean {
  try {
    const require = createRequire(import.meta.url);
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export const loggerOptions: LoggerOptions = {
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-service-token"]',
      'req.headers["x-api-key"]',
      'req.headers.cookie',
      '*.token',
      '*.secret',
      '*.password',
      '*.apiKey',
      '*.privateKey',
      '*.GITHUB_INSTALLATION_TOKEN',
      '*.MODEL_API_KEY',
      '*.GEMINI_API_KEY',
    ],
    censor: '[REDACTED]',
  },
  ...(env.NODE_ENV === 'development' && hasPinoPretty()
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
};

export const logger: Logger = pino(loggerOptions);
