import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { BridgedLogin, CopyJob, CopyReport } from "@repo/contract/bridge/bridge-protocol";
import postgres from "postgres";

import { startCopy, STOPPED_COPY } from "./copy-job";

const databaseUrl = process.env.TEST_POSTGRES_URL;

const endpoint = (url: string) => {
  const parsed = new URL(url);

  return {
    login: {
      ca: null,
      database: decodeURIComponent(parsed.pathname.slice(1)),
      sslMode: "disable",
      user: decodeURIComponent(parsed.username),
    } satisfies BridgedLogin,
    password: decodeURIComponent(parsed.password),
    target: { host: parsed.hostname, port: Number(parsed.port || "5432") },
  };
};

describe("a copy the bridge runs", { skip: databaseUrl === undefined }, () => {
  const schema = `bridge_stop_${randomBytes(4).toString("hex")}`;
  let admin: postgres.Sql;

  before(async () => {
    admin = postgres(databaseUrl ?? "", { max: 1, onnotice: () => null });
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
  });

  after(async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end({ timeout: 1 });
  });

  test("stops when its relay stops: nothing written, no connection left, the server told", async () => {
    const { login, password, target } = endpoint(databaseUrl ?? "");
    const reports: CopyReport[] = [];
    const reported = new EventTarget();
    const tableStarted = once(reported, "progress");
    const stopping = new AbortController();

    const job = {
      after: [],
      before: [`CREATE TABLE "${schema}".copied (n int, pad text)`],
      copy: "00000000-0000-4000-8000-0000000000c1",
      source: { kind: "bridge", login },
      statementTimeoutMs: 60_000,
      tables: [
        {
          into: `COPY "${schema}".copied (n, pad) FROM STDIN`,
          out: "COPY (SELECT n, repeat('x', 2000) FROM generate_series(1, 20000) AS n WHERE pg_sleep(0.0001)::text = '') TO STDOUT",
        },
      ],
      target: { kind: "bridge", login },
    } satisfies CopyJob;

    const started = await startCopy(
      {
        allowPrivateRemote: true,
        log: () => null,
        passwordFor: () => Promise.resolve(password),
        report: (report) => {
          reports.push(report);

          if (report.kind === "progress" && (report.rows[0] ?? 0) > 0) {
            reported.dispatchEvent(new Event("progress"));
          }

          return Promise.resolve(null);
        },
        target,
      },
      job,
      stopping.signal,
    );

    assert.ok(!(started instanceof Error), String(started));
    await tableStarted;
    stopping.abort();
    await started.running;

    const last = reports.at(-1);
    assert.equal(last?.kind, "finished");
    assert.equal(last.kind === "finished" ? last.error : null, STOPPED_COPY);

    const [made] = await admin.unsafe("SELECT to_regclass($1)::text AS name", [
      `"${schema}".copied`,
    ]);

    assert.equal(made?.name ?? null, null, "the target's transaction rolled back");

    await admin.unsafe("SELECT pg_sleep(0.5)");

    const [left] = await admin.unsafe(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND (query LIKE $1 OR query LIKE $2)",
      [`%"${schema}".copied%`, "%generate_series(1, 20000)%pg_sleep%"],
    );

    assert.equal(left?.n, 0, "both connections closed");
  });
});
