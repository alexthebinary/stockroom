import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import pg from "pg";

const v2Dir = resolve(import.meta.dirname, "../../..");
const dbPrefix = "profitindex_test_";

async function worktreeDatabaseUrl(): Promise<string> {
  const gitOptions = { cwd: v2Dir, encoding: "utf8" } as const;
  const branch = execFileSync("git", ["branch", "--show-current"], gitOptions).trim();
  // wt-new uses team/<name> for its branches. Detached worktrees use their directory name.
  const worktree = branch.replace(/^team\//, "") || basename(resolve(v2Dir, ".."));
  const database = (dbPrefix + worktree.toLowerCase().replace(/[^a-z0-9_]/g, "_")).slice(0, 63);
  const url = new URL("postgresql://profitindex:profitindex@localhost:5432/postgres");
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (rowCount === 0) await client.query(`CREATE DATABASE "${database}"`);
  } catch (error) {
    if (!(error instanceof pg.DatabaseError) || error.code !== "42P04") throw error;
  } finally {
    await client.end();
  }
  url.pathname = database;
  return url.href;
}

/**
 * Tests run against a real Postgres (TEST_DATABASE_URL), never a mock: the
 * CHECK constraints and the balance trigger are part of what is under test.
 * The schema is dropped and rebuilt from the migrations once per run, which
 * also proves the migrations apply to an empty database.
 */
/**
 * Two runs on the same branch share one test database and would drop each
 * other's schema mid-run (seen 2026-11-29: deadlocks, 401s, missing FKs).
 * Each run holds a session advisory lock keyed by the database name from
 * setup until teardown; a second run waits. Postgres releases the lock when
 * the holding process dies, so a crashed run never leaves it stuck.
 */
async function lockTestDatabase(url: string): Promise<() => Promise<void>> {
  const database = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const lock = new pg.Client({ connectionString: admin.href });
  await lock.connect();
  const key = `profitindex-test:${database}`;
  const { rows } = await lock.query("SELECT pg_try_advisory_lock(hashtext($1)) AS got", [key]);
  if (!rows[0]?.got) {
    console.warn(`[global-setup] another test run is using ${database}; waiting for it to finish`);
    await lock.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
  }
  return async () => {
    try { await lock.query("SELECT pg_advisory_unlock(hashtext($1))", [key]); } finally { await lock.end(); }
  };
}

export default async function setup() {
  const envFile = resolve(v2Dir, ".env");
  if (existsSync(envFile)) loadEnvFile(envFile);
  const url = process.env.TEST_DATABASE_URL ?? await worktreeDatabaseUrl();
  // Vitest copies the parent process environment when it launches its workers.
  process.env.TEST_DATABASE_URL = url;
  const unlock = await lockTestDatabase(url);
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  } catch (error) {
    await unlock();
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
  try {
    execSync("npx prisma migrate deploy", { cwd: resolve(import.meta.dirname, ".."), env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  } catch (error) {
    await unlock();
    throw error;
  }
  return unlock;
}
