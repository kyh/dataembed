/**
 * After `db:start` wrote `.env.local` (the Supabase CLI's `status --env`, which replaces the
 * file): creates a `sample` database on the same local server, for the sample engine
 * (`@repo/service/sample`), and points `SAMPLE_DATABASE_URL` at it. A database of its own, never
 * POSTGRES_URL's: every workspace's sample gets a schema and a role on it. TLS is off, as the
 * local server has none.
 */
import { appendFileSync, readFileSync } from "node:fs";

import postgres from "postgres";

const ENV_FILE = new URL("../../../.env.local", import.meta.url);
const SAMPLE_DATABASE = "sample";

const written = readFileSync(ENV_FILE, "utf-8");
const lines = written.split("\n");
const appUrl = lines
  .find((line) => line.startsWith("POSTGRES_URL="))
  ?.slice("POSTGRES_URL=".length)
  .replaceAll(/^"|"$/gu, "");
if (!appUrl) {
  throw new Error("db:start wrote no POSTGRES_URL to .env.local.");
}

const sql = postgres(appUrl, { max: 1, onnotice: () => null });
try {
  const [existing] = await sql`SELECT 1 FROM pg_database WHERE datname = ${SAMPLE_DATABASE}`;
  if (!existing) {
    await sql.unsafe(`CREATE DATABASE ${SAMPLE_DATABASE}`);
  }
} finally {
  await sql.end({ timeout: 1 });
}

const sampleUrl = new URL(appUrl);
sampleUrl.pathname = `/${SAMPLE_DATABASE}`;
sampleUrl.searchParams.set("sslmode", "disable");
if (!lines.some((line) => line.startsWith("SAMPLE_DATABASE_URL="))) {
  const separator = written === "" || written.endsWith("\n") ? "" : "\n";
  appendFileSync(ENV_FILE, `${separator}SAMPLE_DATABASE_URL=${sampleUrl.toString()}\n`);
}
process.stdout.write(`The sample database is ${SAMPLE_DATABASE}: SAMPLE_DATABASE_URL is set.\n`);
