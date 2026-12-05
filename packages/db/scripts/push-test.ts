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

const prepareDatabase = async ({ rebuild }: { rebuild: boolean }) => {
  const sql = postgres(maintenanceUrl.toString(), {
    connection: { client_min_messages: "error" },
    max: 1,
  });

  try {
    if (rebuild) {
      await sql`DROP DATABASE IF EXISTS ${sql(database)} WITH (FORCE)`;
    }

    const [existing] = await sql`SELECT 1 FROM pg_database WHERE datname = ${database}`;

    if (!existing) {
      await sql`CREATE DATABASE ${sql(database)}`;

      if (!rebuild) {
        process.stdout.write(`Created the test database "${database}".\n`);
      }
    }
  } finally {
    await sql.end({ timeout: 1 });
  }
};

await prepareDatabase({ rebuild: false });

// WARNING: drizzle.config.ts prefers POSTGRES_URL_NON_POOLING, which names the app's database, never this one.
Reflect.deleteProperty(process.env, "POSTGRES_URL_NON_POOLING");

process.env.POSTGRES_URL = url;

const config = fileURLToPath(new URL("../drizzle.config.ts", import.meta.url));

const rebuildAndPush = async (questions: number) => {
  await prepareDatabase({ rebuild: true });
  process.stdout.write(
    `Test database "${database}" rebuilt: drizzle-kit asked ${questions} questions about its old schema.\n`,
  );

  return await push({ config });
};

const firstReport = await push({ config });

const report =
  firstReport.status === "missing_hints"
    ? await rebuildAndPush(firstReport.unresolved.length)
    : firstReport;

const pushed = report.status === "ok" || report.status === "no_changes";

if (pushed) {
  process.stdout.write(`Test schema pushed to "${database}" (${report.status}).\n`);
} else {
  process.stderr.write(`${JSON.stringify(report, null, 2)}\n`);
}

// WARNING: drizzle-kit's push keeps its connection open, so only an exit ends the script.
process.exit(pushed ? 0 : 1);
