import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Database = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  pgPool?: Pool;
  db?: Database;
};

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  return new Pool({ connectionString });
}

export function getDb(): Database {
  if (!globalForDb.pgPool) {
    globalForDb.pgPool = createPool();
  }
  if (!globalForDb.db) {
    globalForDb.db = drizzle(globalForDb.pgPool, { schema });
  }
  return globalForDb.db;
}

export const db: Database = new Proxy({} as Database, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
