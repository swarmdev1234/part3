import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.trim().toLowerCase() === 'true';
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVICE_MODE: z.enum(['all', 'api', 'worker']).default('all'),
  PORT: z.coerce.number().int().positive().default(3003),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('*'),

  // MongoDB
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/swarmdev_monitoring'),
  MONGODB_DB_NAME: z.string().min(1).default('swarmdev_monitoring'),

  // Redis & BullMQ
  REDIS_URL: z.string().optional().default(''),
  REDIS_HOST: z.string().min(1).default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  REDIS_TLS: booleanFromEnv.default(false),
  REDIS_QUEUE_PREFIX: z.string().min(1).default('swarmdev'),
  EVENT_QUEUE_NAME: z.string().min(1).default('agent.events.v1'),
  EVENT_DLQ_NAME: z.string().min(1).default('agent.events.dlq.v1'),
  EVENT_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  QUEUE_RETRY_ATTEMPTS: z.coerce.number().int().positive().default(5),
  QUEUE_BACKOFF_DELAY_MS: z.coerce.number().int().positive().default(1000),

  // Authentication
  MONITORING_SERVICE_AUTH_SECRET: z
    .string()
    .min(1)
    .default('dev-monitoring-secret-key-12345'),
  BFF_SERVICE_TOKEN: z.string().min(1).default('swarmdev_bff_internal_token_secret'),
  DEV_AUTH_MOCK_MODE: booleanFromEnv.default(false),

  // Payload limits & rate limiting
  EVENT_MAX_PAYLOAD_BYTES: z.coerce.number().int().positive().default(262144),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),

  // Heartbeat & stale detection
  HEARTBEAT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(45),
  HEARTBEAT_CHECK_INTERVAL_MS: z.coerce.number().int().positive().default(15000),

  // Realtime
  REALTIME_TRANSPORT: z.enum(['sse', 'disabled']).default('sse'),
  REALTIME_REPLAY_BUFFER_SIZE: z.coerce.number().int().positive().default(200),
  REALTIME_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  REALTIME_CHANNEL_PREFIX: z.string().min(1).default('swarmdev:monitoring:events'),

  // Optional Core Backend forwarding
  CORE_STATUS_SYNC_ENABLED: booleanFromEnv.default(false),
  CORE_BACKEND_URL: z.string().url().default('http://127.0.0.1:3000'),
  CORE_MONITORING_SERVICE_TOKEN: z
    .string()
    .min(1)
    .default('swarmdev_monitoring_internal_token_secret'),

  // Optional AOL Pod Log Tailer (streams worker pod logs via AOL's HTTP API)
  AOL_LOG_STREAM_ENABLED: booleanFromEnv.default(false),
  AOL_SERVICE_URL: z.string().url().default('http://127.0.0.1:3002'),
  AOL_LOG_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1500),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  // Support REDIS_URL parsing if host/port were not explicitly set
  const merged: Record<string, string | undefined> = { ...source };
  if (merged.REDIS_URL && !source.REDIS_HOST) {
    try {
      const parsedUrl = new URL(merged.REDIS_URL);
      if (parsedUrl.hostname) merged.REDIS_HOST = parsedUrl.hostname;
      if (parsedUrl.port) merged.REDIS_PORT = parsedUrl.port;
      if (parsedUrl.password && !source.REDIS_PASSWORD) {
        merged.REDIS_PASSWORD = decodeURIComponent(parsedUrl.password);
      }
      if (parsedUrl.protocol === 'rediss:' && !source.REDIS_TLS) {
        merged.REDIS_TLS = 'true';
      }
    } catch {
      // Let Zod report invalid configuration if needed
    }
  }

  // Support alias MONITORING_SERVICE_TOKEN if MONITORING_SERVICE_AUTH_SECRET is unset
  if (!merged.MONITORING_SERVICE_AUTH_SECRET && merged.MONITORING_SERVICE_TOKEN) {
    merged.MONITORING_SERVICE_AUTH_SECRET = merged.MONITORING_SERVICE_TOKEN;
  }

  const parsed = envSchema.safeParse(merged);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  return parsed.data;
}

export const env: EnvConfig = loadEnv();
