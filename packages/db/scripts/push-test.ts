import { fileURLToPath } from "node:url";

import { push } from "drizzle-kit/cli";
import postgres from "postgres";

const url = process.env.TEST_POSTGRES_URL;

if (url === undefined || url === "") {
  process.stdout.write("TEST_POSTGRES_URL is unset: no test database to push.\n");
  process.exit(0);
}

const maintenanceUrl = new URL(url);
const database = decodeURIComponent(maintenanceUrl.pathname.slice(1));

maintenanceUrl.pathname = "/postgres";

const sql = postgres(maintenanceUrl.toString(), {
  connection: { client_min_messages: "error" },
  max: 1,
});

try {
  const [existing] = await sql`SELECT 1 FROM pg_database WHERE datname = ${database}`;

  if (!existing) {
    await sql`CREATE DATABASE ${sql(database)}`;
    process.stdout.write(`Created the test database "${database}".\n`);
  }
} finally {
  await sql.end({ timeout: 1 });
}

// WARNING: drizzle.config.ts prefers POSTGRES_URL_NON_POOLING, which names the app's database, never this one.
Reflect.deleteProperty(process.env, "POSTGRES_URL_NON_POOLING");

process.env.POSTGRES_URL = url;

const report = await push({
  config: fileURLToPath(new URL("../drizzle.config.ts", import.meta.url)),
  force: true,
});

const pushed = report.status === "ok" || report.status === "no_changes";

if (pushed) {
  process.stdout.write(`Test schema pushed to "${database}" (${report.status}).\n`);
} else {
  process.stderr.write(`${JSON.stringify(report, null, 2)}\n`);
}

// WARNING: drizzle-kit's push keeps its connection open, so only an exit ends the script.
process.exit(pushed ? 0 : 1);
