import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    testDatabaseUrls: string[];
  }
}

const apiDir = resolve(import.meta.dirname, "..");
const v2Dir = resolve(apiDir, "../..");

function databaseScope() {
  const envFile = resolve(v2Dir, ".env");
  if (existsSync(envFile)) loadEnvFile(envFile);
  const override = process.env.TEST_DATABASE_URL;
  const url = URL.parse(override ?? "postgresql://profitindex:profitindex@localhost:5432/postgres");
  if (!url || (url.protocol !== "postgresql:" && url.protocol !== "postgres:")) {
    throw new Error("TEST_DATABASE_URL must be a PostgreSQL URL");
  }

  const name = override
    ? decodeURIComponent(url.pathname.slice(1))
    : execFileSync("git", ["branch", "--show-current"], { cwd: v2Dir, encoding: "utf8" }).trim().replace(/^team\//, "")
      || basename(resolve(v2Dir, ".."));
  const label = name.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 24);
  const hash = createHash("sha256").update(JSON.stringify([Boolean(override), name])).digest("hex").slice(0, 12);
  // Even an explicit URL only selects the server and namespace. The runner
  // creates and drops its own databases, never the database named in the URL.
  const prefix = `profitindex_test_${label}_${hash}`;
  url.searchParams.delete("schema");
  return { prefix, url };
}

function migrationHash() {
  const migrations = readdirSync(resolve(apiDir, "prisma/migrations"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(apiDir, resolve(entry.parentPath, entry.name)))
    .sort();
  const hash = createHash("sha256");
  for (const file of ["prisma.config.ts", "prisma/schema.prisma", ...migrations]) {
    const bytes = readFileSync(resolve(apiDir, file));
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  return hash.digest("hex");
}

function databaseUrl(base: URL, database: string) {
  const url = new URL(base);
  url.pathname = database;
  return url.href;
}

export default async function setup(project: TestProject) {
  const { prefix, url } = databaseScope();
  const admin = new pg.Client({ connectionString: databaseUrl(url, "postgres") });
  await admin.connect();
  const template = `${prefix}_template`;
  const workers: string[] = [];
  const drop = (name: string) => admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  const cleanup = async () => {
    try {
      for (const name of workers) await drop(name);
    } finally {
      // Ending the session releases the run-level lock, including on failures.
      await admin.end();
    }
  };

  try {
    const key = `profitindex-test:${prefix}`;
    const { rows: [lock] } = await admin.query("SELECT pg_try_advisory_lock(hashtext($1)) AS got", [key]);
    if (!lock.got) {
      console.warn("[global-setup] another run is using this test database namespace; waiting");
      await admin.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
    }

    // A killed run may have left clones, including slots above today's worker count.
    const { rows: staleWorkers } = await admin.query(
      "SELECT datname FROM pg_database WHERE datname ~ $1",
      [`^${prefix}_w[1-9][0-9]*$`],
    );
    for (const { datname } of staleWorkers) await drop(datname);

    const hash = migrationHash();
    const { rows: [cached] } = await admin.query(
      "SELECT shobj_description(oid, 'pg_database') AS hash FROM pg_database WHERE datname = $1",
      [template],
    );
    if (cached?.hash !== hash) {
      console.log("[global-setup] building test database template from migrations");
      await drop(template);
      await admin.query(`CREATE DATABASE "${template}" TEMPLATE template0`);
      execFileSync(process.execPath, [resolve(v2Dir, "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
        cwd: apiDir,
        env: { ...process.env, DATABASE_URL: databaseUrl(url, template) },
        stdio: "pipe",
      });
      // A failed migration leaves no marker. The next run rebuilds it.
      await admin.query(`COMMENT ON DATABASE "${template}" IS '${hash}'`);
    } else {
      console.log("[global-setup] reusing migrated test database template");
    }

    for (let slot = 1; slot <= project.config.maxWorkers; slot++) {
      const name = `${prefix}_w${slot}`;
      workers.push(name);
      await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
    }

    project.provide("testDatabaseUrls", workers.map((name) => databaseUrl(url, name)));
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
