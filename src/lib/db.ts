import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

export type Queryable = {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
};

const databaseUrl = () => process.env.DATABASE_URL?.trim() ?? "";
const published = () => (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";

const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<PGlite>;
  dbReady?: Promise<void>;
};

function shouldUseMemoryDb(): boolean {
  return process.env.PGLITE_MEMORY === "1" || process.env.VITEST === "1" || process.env.NODE_ENV === "production";
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  await ensureReady();
  return sqlUnseeded<T>(text, params);
}

export async function sqlUnseeded<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  await ensureMigrated();
  if (databaseUrl() !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl(), max: 5 });
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  return (await (await localDb()).query<T>(text, params)).rows;
}

export async function withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
  await ensureReady();
  return withTransactionUnseeded(fn);
}

export async function withTransactionUnseeded<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
  await ensureMigrated();
  if (databaseUrl() !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl(), max: 5 });
    const client = await cache.dbPool.connect();
    try {
      await client.query("begin");
      const result = await fn({
        query: async <R>(text: string, params: unknown[] = []) => {
          const res = await client.query(text, params);
          return { rows: res.rows as R[] };
        },
      });
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  const db = await localDb();
  return db.transaction(async (tx) =>
    fn({
      query: async <R>(text: string, params: unknown[] = []) => {
        const res = await tx.query<R>(text, params);
        return { rows: res.rows };
      },
    }),
  );
}

export async function ensureReady(): Promise<void> {
  cache.dbReady ??= boot().catch((error: unknown) => {
    cache.dbReady = undefined;
    throw error;
  });
  await cache.dbReady;
}

async function ensureMigrated(): Promise<void> {
  await ensureConnection();
  await applyLocalMigrations();
}

async function boot(): Promise<void> {
  await ensureMigrated();
  if (process.env.SEED_ON_START === "0") return;
  const { seedIfEmpty } = await import("./seed");
  await seedIfEmpty();
}

async function ensureConnection(): Promise<void> {
  if (databaseUrl() !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl(), max: 5 });
    return;
  }
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published() && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  await localDb();
}

async function localDb(): Promise<PGlite> {
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

async function startLocal(): Promise<PGlite> {
  const db = new PGlite(shouldUseMemoryDb() ? undefined : ".pglite");
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)");
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

async function applyLocalMigrations(): Promise<void> {
  if (databaseUrl() !== "") return;
  const db = await localDb();
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const files = (await readdir("migrations").catch(() => [])).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files.filter((f) => !done.has(f))) {
    const migration = await readFile(`migrations/${file}`, "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(migration);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
  }
}

export async function resetDbForTests(): Promise<void> {
  if (cache.dbLocal) {
    const db = await cache.dbLocal.catch(() => undefined);
    await db?.close().catch(() => undefined);
  }
  if (cache.dbPool) {
    await cache.dbPool.end().catch(() => undefined);
  }
  cache.dbLocal = undefined;
  cache.dbPool = undefined;
  cache.dbReady = undefined;
  process.env.PGLITE_MEMORY = "1";
  process.env.SEED_ON_START = "0";
  await ensureMigrated();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
