import { appendFileSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import postgres from "postgres";

const ENV_FILE = new URL("../../../.env.database", import.meta.url);
const SAMPLE_DATABASE = "sample";

const written = readFileSync(ENV_FILE, "utf-8");
const env = parseEnv(written);
const appUrl = env.POSTGRES_URL;

if (appUrl === undefined || appUrl === "") {
  throw new Error("db:start wrote no POSTGRES_URL to .env.database.");
}

const sql = postgres(appUrl, { max: 1, connection: { client_min_messages: "error" } });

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

if (env.SAMPLE_DATABASE_URL === undefined) {
  const separator = written === "" || written.endsWith("\n") ? "" : "\n";
  appendFileSync(ENV_FILE, `${separator}SAMPLE_DATABASE_URL=${sampleUrl.toString()}\n`);
}

process.stdout.write(`The sample database is ${SAMPLE_DATABASE}: SAMPLE_DATABASE_URL is set.\n`);
