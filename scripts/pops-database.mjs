// Use direct PostgreSQL connections supplied as environment variables.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { databaseConnectionOptions } from "../lib/reading-river/database-connection.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const legacy = join(root, "prisma/migrations");
const dedicated = join(root, "prisma/pops-migrations");
const historyTable = "_pops_schema_migrations";
const copyTable = "_pops_copy_state";
const additiveTables = ["PopsDraftQuestion", "PopsDraftReference", "PopsDraftResponse", "PopsPasskey", "PopsPasskeyChallenge"];
const tableName = /^(?:Pops[A-Za-z0-9]+|RateLimitBucket)$/;
const identifier = (name) => '"' + name.replaceAll('"', '""') + '"';
const tablePath = (name) => 'public.' + identifier(name);
const rateLimitFilter = ` WHERE left("name", 5) = 'pops_'`;
const fenceName = "pops_database_move_fence";

function directUrl(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} to a direct PostgreSQL connection.`);
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
      url.hostname.split(".")[0].endsWith("-pooler") || !url.pathname.slice(1) ||
      [...url.searchParams.keys()].some((key) => !["sslmode", "channel_binding", "schema", "connect_timeout"].includes(key)) ||
      (url.searchParams.has("schema") && url.searchParams.get("schema") !== "public")) {
    throw new Error(`${name} must select a database's public schema on a direct PostgreSQL endpoint.`);
  }
  return url;
}

async function withClient(url, fn) {
  const { Client = pg.Client, ...options } = databaseConnectionOptions(url.href);
  const client = new Client(options);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function tables(db) {
  const result = await db.query(`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name COLLATE "C"
  `);
  return result.rows.map(({ name }) => name);
}

async function targetTables(db) {
  const all = await tables(db);
  if (all.some((name) => name !== historyTable && name !== copyTable && !tableName.test(name))) {
    throw new Error("The destination contains non-POps tables.");
  }
  return all.filter((name) => tableName.test(name));
}

async function migrationFiles() {
  const historic = (await readdir(legacy)).filter((name) => name === "202605171330_reading_river_rate_limits" ||
    (/^\d+_pops_/.test(name) && name <= "20261201190000_pops_mcp_maintenance"));
  const current = (await readdir(dedicated, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  return new Map([
    ...historic.map((name) => [name, join(legacy, name, "migration.sql")]),
    ...current.map(({ name }) => [name, join(dedicated, name, "migration.sql")]),
  ].sort(([a], [b]) => a.localeCompare(b)));
}

async function schema(target) {
  const migrations = await migrationFiles();
  await withClient(target, async (db) => {
    // Lock the migration session so concurrent operators cannot apply the same file.
    await db.query("SELECT pg_advisory_lock(1367900767)");
    const existing = await targetTables(db);
    if (existing.length && !(await tables(db)).includes(historyTable)) {
      throw new Error("Use an empty database for the initial POps schema.");
    }
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.${historyTable} (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await db.query(`SELECT name, checksum FROM public.${historyTable}`);
    const applied = new Map(rows.map(({ name, checksum }) => [name, checksum]));
    if ([...applied.keys()].some((name) => !migrations.has(name))) {
      throw new Error("A migration already applied to POps is missing from this checkout.");
    }
    for (const [name, path] of migrations) {
      const file = await readFile(path, "utf8");
      const checksum = createHash("sha256").update(file).digest("hex");
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) throw new Error(`Applied POps migration ${name} has changed.`);
        continue;
      }
      // Some historical files wrap their statements in BEGIN/COMMIT. Use
      // the outer transaction so the history and schema commit together.
      const sql = file.trim().replace(/^BEGIN;\s*([\s\S]*?)\s*COMMIT;$/i, "$1");
      await db.query("BEGIN");
      try {
        await db.query(sql);
        await db.query(`INSERT INTO public.${historyTable} (name, checksum) VALUES ($1, $2)`, [name, checksum]);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw new Error(`POps migration ${name} failed (${error.code ?? "database error"}).`);
      }
      console.log(`Applied ${name}`);
    }
    console.log("Dedicated POps schema is current.");
  });
}

async function columns(db, names) {
  const result = await db.query(`
    SELECT table_name, column_name, udt_name, is_nullable
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1)
    ORDER BY table_name COLLATE "C", ordinal_position
  `, [names]);
  return JSON.stringify(result.rows);
}

function selection(name) {
  return name === "RateLimitBucket" ? rateLimitFilter : "";
}

async function fingerprint(db, name) {
  const result = await db.query(`
    SELECT count(*)::text AS count, md5(coalesce(string_agg(hash, '' ORDER BY hash), '')) AS digest
    FROM (SELECT md5(to_jsonb(t)::text) AS hash FROM ${tablePath(name)} t${selection(name)}) AS checks
  `);
  return result.rows[0];
}

async function copyRows(source, target, name) {
  const table = tablePath(name);
  await source.query(`DECLARE copy_rows NO SCROLL CURSOR FOR SELECT to_jsonb(t)::text AS row FROM ${table} t${selection(name)}`);
  while (true) {
    const { rows } = await source.query("FETCH FORWARD 100 FROM copy_rows");
    if (!rows.length) break;
    const json = "[" + rows.map(({ row }) => row).join(",") + "]";
    await target.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1)`, [json]);
  }
  await source.query("CLOSE copy_rows");
}

async function sourceTables(source) {
  const names = (await tables(source)).filter((name) => tableName.test(name) && name !== "RateLimitBucket");
  if (!names.includes("PopsIdea") || !names.includes("PopsSession")) {
    throw new Error("The source does not have the expected POps schema.");
  }
  return names;
}

async function setSourceFence(url, enabled) {
  await withClient(url, async (source) => {
    await source.query("BEGIN");
    await source.query("SET LOCAL lock_timeout = '3s'");
    const names = await sourceTables(source);
    if (enabled) {
      await source.query(`
        CREATE OR REPLACE FUNCTION public.${fenceName}() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'POps is temporarily unavailable during its database migration.' USING ERRCODE = '55000';
        END
        $$
      `);
    }
    for (const name of names) {
      await source.query(enabled
        ? `CREATE OR REPLACE TRIGGER ${fenceName}
           BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${tablePath(name)}
           FOR EACH STATEMENT EXECUTE FUNCTION public.${fenceName}()`
        : `DROP TRIGGER IF EXISTS ${fenceName} ON ${tablePath(name)}`);
    }
    if (!enabled) await source.query(`DROP FUNCTION IF EXISTS public.${fenceName}()`);
    await source.query("COMMIT");
    console.log(enabled ? "Source POps writes are fenced." : "Source POps writes are enabled.");
  });
}

async function assertFenced(source, names) {
  const { rows } = await source.query(`
    SELECT count(*)::int AS count FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = ANY($1)
      AND t.tgname = $2 AND t.tgenabled IN ('O', 'A')
  `, [names, fenceName]);
  if (rows[0].count !== names.length) throw new Error("Fence source POps writes before copying.");
}

function requireDistinct(from, to) {
  if (from.hostname === to.hostname && (from.port || "5432") === (to.port || "5432") &&
      decodeURIComponent(from.pathname) === decodeURIComponent(to.pathname)) {
    throw new Error("The source and destination must be different databases.");
  }
}

async function validateSchema(source, target, names) {
  const actual = await targetTables(target);
  if (names.some((name) => !actual.includes(name)) || actual.some((name) => !names.includes(name) && !additiveTables.includes(name)) ||
      await columns(source, names) !== await columns(target, names)) {
    throw new Error("Source and destination POps schemas differ.");
  }
  return actual;
}

async function requireEmpty(target, names) {
  for (const name of names) {
    if ((await target.query(`SELECT 1 FROM ${tablePath(name)} LIMIT 1`)).rowCount) {
      throw new Error(`The destination table ${name} already contains data.`);
    }
  }
}

async function check(from, to) {
  requireDistinct(from, to);
  await withClient(from, async (source) => withClient(to, async (target) => {
    const names = [...await sourceTables(source), "RateLimitBucket"];
    const actual = await validateSchema(source, target, names);
    await requireEmpty(target, actual);
    console.log(`Verified ${names.length} matching source tables and ${actual.length - names.length} additive tables in the empty destination.`);
  }));
}

async function digests(db, names) {
  const result = {};
  for (const name of names) result[name] = await fingerprint(db, name);
  return result;
}

function sameDigests(a, b, names) {
  return names.every((name) => a[name]?.count === b[name]?.count && a[name]?.digest === b[name]?.digest);
}

async function copy(from, to, snapshot) {
  requireDistinct(from, to);
  const sourceIdentity = `${from.hostname}:${from.port || "5432"}${from.pathname}`;
  await withClient(from, async (source) => {
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const pops = await sourceTables(source);
    if (!snapshot) await assertFenced(source, pops);
    const names = [...pops, "RateLimitBucket"];

    await withClient(to, async (target) => {
      await target.query("BEGIN");
      await target.query("SET LOCAL lock_timeout = '5s'");
      await target.query("SELECT pg_advisory_xact_lock(1367900767)");
      const actual = await validateSchema(source, target, names);
      await target.query(`LOCK TABLE ${actual.map(tablePath).join(", ")} IN ACCESS EXCLUSIVE MODE`);
      await target.query(`CREATE TABLE IF NOT EXISTS public.${copyTable} (
        id integer PRIMARY KEY CHECK (id = 1), source text NOT NULL, fingerprints jsonb NOT NULL
      )`);
      const { rows: [previous] } = await target.query(`SELECT source, fingerprints FROM public.${copyTable} WHERE id = 1`);
      if (previous) {
        if (snapshot || previous.source !== sourceIdentity ||
            Object.keys(previous.fingerprints).length !== actual.length ||
            !sameDigests(previous.fingerprints, await digests(target, actual), actual)) {
          throw new Error("The destination contains changes since its initial snapshot.");
        }
        await target.query(`TRUNCATE ${actual.map(tablePath).join(", ")}`);
      } else {
        await requireEmpty(target, actual);
      }

      // Keep constraints enabled. Defer checks until all referenced rows
      // have been inserted, then restore their original modes before commit.
      const { rows: constraints } = await target.query(`
        SELECT c.relname AS "table", f.conname AS name
        FROM pg_constraint f JOIN pg_class c ON c.oid = f.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE f.contype = 'f' AND NOT f.condeferrable AND n.nspname = 'public' AND c.relname = ANY($1)
      `, [names]);
      for (const item of constraints) {
        await target.query(`ALTER TABLE ${tablePath(item.table)} ALTER CONSTRAINT ${identifier(item.name)} DEFERRABLE`);
      }
      await target.query("SET CONSTRAINTS ALL DEFERRED");
      for (const name of names) await copyRows(source, target, name);
      await target.query("SET CONSTRAINTS ALL IMMEDIATE");
      for (const item of constraints) {
        await target.query(`ALTER TABLE ${tablePath(item.table)} ALTER CONSTRAINT ${identifier(item.name)} NOT DEFERRABLE`);
      }

      const expected = await digests(source, names);
      const verified = await digests(target, actual);
      if (!sameDigests(expected, verified, names)) throw new Error("Verification failed while comparing copied POps rows.");
      if (snapshot) {
        await target.query(`INSERT INTO public.${copyTable} (id, source, fingerprints) VALUES (1, $1, $2)`,
          [sourceIdentity, JSON.stringify(verified)]);
      } else {
        await target.query(`DELETE FROM public.${copyTable} WHERE id = 1`);
      }
      await target.query("COMMIT");
      console.log(`Verified ${names.length} source tables. Copied ${Object.values(expected).reduce((total, { count }) => total + Number(count), 0)} rows.`);
    });
    await source.query("COMMIT");
  });
}

async function verifySnapshot(to) {
  await withClient(to, async (target) => {
    await target.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const names = await targetTables(target);
    const { rows: [snapshot] } = await target.query(`SELECT fingerprints FROM public.${copyTable} WHERE id = 1`);
    if (!snapshot || Object.keys(snapshot.fingerprints).length !== names.length ||
        !sameDigests(snapshot.fingerprints, await digests(target, names), names)) {
      throw new Error("The destination no longer matches its initial snapshot.");
    }
    await target.query("COMMIT");
    console.log(`Verified the saved snapshot across ${names.length} destination tables.`);
  });
}

async function main() {
  const operation = process.argv[2];
  if (operation === "schema") return schema(directUrl("POPS_DATABASE_URL"));
  if (operation === "verify") return verifySnapshot(directUrl("POPS_DATABASE_URL"));
  if (["check", "snapshot", "copy"].includes(operation)) {
    const from = directUrl("POPS_SOURCE_DATABASE_URL");
    const to = directUrl("POPS_DATABASE_URL");
    return operation === "check" ? check(from, to) : copy(from, to, operation === "snapshot");
  }
  if (operation === "fence" || operation === "unfence") {
    return setSourceFence(directUrl("POPS_SOURCE_DATABASE_URL"), operation === "fence");
  }
  throw new Error("Use schema, check, snapshot, verify, fence, copy, or unfence.");
}

main().catch((error) => {
  // Driver details can contain data values. Print only vetted command errors or codes.
  console.error(error.code ? `POps database operation failed (${error.code}).` : error.message);
  process.exitCode = 1;
});
