import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;

const migrationsDir = fileURLToPath(new URL("../db/migrations/", import.meta.url));

// Ohne DATABASE_URL laeuft die App weiter (Live-Suche funktioniert), nur die
// Historie ist dann nicht verfuegbar. Das haelt den lokalen Start ohne
// Postgres moeglich.
export const pool = config.databaseUrl
  ? new Pool({
      connectionString: config.databaseUrl,
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    })
  : null;

export const hasDatabase = Boolean(pool);

if (pool) {
  pool.on("error", (error) => {
    console.error("[db] unerwarteter Fehler im Verbindungspool:", error.message);
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fuehrt eine Funktion unter einer Advisory-Lock aus. Damit koennen sich API
 * und Job (oder zwei Job-Instanzen) nicht gleichzeitig ins Request-Budget der
 * Tankerkoenig-API schneiden.
 */
export const withAdvisoryLock = async (lockName, fn) => {
  if (!pool) {
    return null;
  }

  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      "select pg_try_advisory_lock(hashtext($1)) as locked",
      [lockName],
    );

    if (!rows[0]?.locked) {
      return null;
    }

    try {
      return await fn(client);
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [lockName]);
    }
  } finally {
    client.release();
  }
};

const ensureMigrationsTable = async (client) => {
  await client.query(`
    create table if not exists schema_migrations (
      name        text primary key,
      applied_at  timestamptz not null default now()
    )
  `);
};

/**
 * Spielt alle noch nicht angewendeten .sql-Dateien ein. Jede Datei laeuft in
 * einer eigenen Transaktion, damit ein Fehler nichts halb Angewendetes
 * hinterlaesst. Mehrfaches Ausfuehren ist gefahrlos.
 */
export const runMigrations = async ({ logger } = {}) => {
  if (!pool) {
    return 0;
  }

  const files = (await readdir(migrationsDir))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const client = await pool.connect();
  let applied = 0;

  try {
    await ensureMigrationsTable(client);
    const { rows } = await client.query("select name from schema_migrations");
    const done = new Set(rows.map((row) => row.name));

    for (const file of files) {
      if (done.has(file)) {
        continue;
      }

      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
        applied += 1;
        logger?.info?.({ migration: file }, "Migration angewendet");
      } catch (error) {
        await client.query("rollback");
        throw new Error(`Migration ${file} fehlgeschlagen: ${error.message}`);
      }
    }
  } finally {
    client.release();
  }

  return applied;
};
