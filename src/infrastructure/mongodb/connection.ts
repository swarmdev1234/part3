import { MongoClient, type Collection, type Db } from 'mongodb';
import { env } from '../../config/env.js';
import { logger } from '../../shared/logger/logger.js';
import type { AgentEventDoc, AgentSessionDoc, DeadLetterEventDoc } from './models.js';

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectMongoDB(
  uri: string = env.MONGODB_URI,
  dbName: string = env.MONGODB_DB_NAME
): Promise<Db> {
  if (database) {
    return database;
  }

  client = new MongoClient(uri, {
    maxPoolSize: 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 5000,
  });

  await client.connect();
  database = client.db(dbName);
  logger.info({ dbName }, 'Connected to MongoDB');
  return database;
}

export function setMongoDatabase(db: Db): void {
  database = db;
}

export function getDb(): Db {
  if (!database) {
    throw new Error('MongoDB is not connected. Call connectMongoDB() first.');
  }
  return database;
}

export function getAgentEventsCollection(): Collection<AgentEventDoc> {
  return getDb().collection<AgentEventDoc>('agent_events');
}

export function getAgentSessionsCollection(): Collection<AgentSessionDoc> {
  return getDb().collection<AgentSessionDoc>('agent_sessions');
}

export function getDeadLetterEventsCollection(): Collection<DeadLetterEventDoc> {
  return getDb().collection<DeadLetterEventDoc>('agent_dead_letter_events');
}

export async function checkMongoHealth(): Promise<{ status: 'healthy' | 'unhealthy'; error?: string }> {
  try {
    if (!database) {
      return { status: 'unhealthy', error: 'Not connected' };
    }
    await database.command({ ping: 1 });
    return { status: 'healthy' };
  } catch (err) {
    return {
      status: 'unhealthy',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function closeMongoDB(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
  }
  database = null;
}
