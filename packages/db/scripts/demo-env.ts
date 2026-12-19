import { appendFileSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import postgres from "postgres";

const ENV_FILE = new URL("../../../.env.database", import.meta.url);
const DEMO_DATABASE = "demo";

const written = readFileSync(ENV_FILE, "utf-8");
const env = parseEnv(written);
const appUrl = env.POSTGRES_URL;

if (appUrl === undefined || appUrl === "") {
  throw new Error("db:start wrote no POSTGRES_URL to .env.database.");
}

const sql = postgres(appUrl, { max: 1, connection: { client_min_messages: "error" } });

try {
  const [existing] = await sql`SELECT 1 FROM pg_database WHERE datname = ${DEMO_DATABASE}`;

  if (!existing) {
    await sql.unsafe(`CREATE DATABASE ${DEMO_DATABASE}`);
  }
} finally {
  await sql.end({ timeout: 1 });
}

const demoUrl = new URL(appUrl);

demoUrl.pathname = `/${DEMO_DATABASE}`;

demoUrl.searchParams.set("sslmode", "disable");

if (env.DEMO_DATABASE_URL === undefined) {
  const separator = written === "" || written.endsWith("\n") ? "" : "\n";
  appendFileSync(ENV_FILE, `${separator}DEMO_DATABASE_URL=${demoUrl.toString()}\n`);
}

process.stdout.write(`The demo database is ${DEMO_DATABASE}: DEMO_DATABASE_URL is set.\n`);
