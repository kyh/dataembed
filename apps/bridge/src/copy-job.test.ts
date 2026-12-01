import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, before, describe, test } from "node:test";

import type { BridgedLogin, CopyJob, CopyReport } from "@repo/contract/bridge/bridge-protocol";
import postgres from "postgres";

import { startCopy, STOPPED_COPY } from "./copy-job.ts";

const databaseUrl = process.env.TEST_POSTGRES_URL;

const endpoint = (url: string) => {
  const parsed = new URL(url);

  return {
    login: {
      ca: null,
      database: decodeURIComponent(parsed.pathname.slice(1)),
      host: parsed.hostname,
      port: Number(parsed.port || "5432"),
      sslMode: "disable",
      user: decodeURIComponent(parsed.username),
    } satisfies BridgedLogin,
    password: decodeURIComponent(parsed.password),
  };
};

const LOGIN = {
  ca: null,
  database: "crm",
  host: "localhost",
  port: 5432,
  sslMode: "disable",
  user: "kim",
} satisfies BridgedLogin;

const vaultOf = (lookup: () => Promise<string | null>) => ({
  keep: async () => {
    await Promise.resolve();
  },
  lookup,
});

const jobOf = (source: CopyJob["source"]) =>
  ({
    after: [],
    before: ["CREATE TABLE s.copied (n int)"],
    copy: "00000000-0000-4000-8000-0000000000c2",
    source,
    statementTimeoutMs: 60_000,
    tables: [{ into: "COPY s.copied (n) FROM STDIN", out: "COPY (SELECT 1) TO STDOUT" }],
    target: { kind: "bridge", login: LOGIN },
  }) satisfies CopyJob;

const finishedOf = (reports: readonly CopyReport[]) =>
  reports.flatMap((report) => (report.kind === "finished" ? [report.error] : []));

describe("a copy stopped before it runs", () => {
  test("a stop while it connects ends it at once, and the server hears it stopped, once", async () => {
    const reports: CopyReport[] = [];
    const asked = new EventTarget();
    const loginAsked = once(asked, "login");
    const stopping = new AbortController();

    const started = startCopy(
      {
        allowPrivateRemote: false,
        log: () => {},
        passwords: vaultOf(async () => await Promise.resolve(null)),
        report: async (report, signal) => {
          reports.push(report);

          if (report.kind === "login") {
            asked.dispatchEvent(new Event("login"));
            await once(signal ?? new AbortController().signal, "abort");
          }

          return null;
        },
      },
      jobOf({ kind: "remote" }),
      stopping.signal,
    );

    await loginAsked;
    const stoppedAt = performance.now();
    stopping.abort();

    const answer = await started.accepted;
    assert.ok(answer instanceof Error);
    assert.equal(answer.message, STOPPED_COPY);
    await started.running;
    assert.ok(performance.now() - stoppedAt < 1000, "at once");
    assert.deepEqual(finishedOf(reports), [STOPPED_COPY]);
  });

  test("one started after its relay stopped connects nowhere and reports stopped", async () => {
    const reports: CopyReport[] = [];
    let passwordsAsked = 0;
    const stopping = new AbortController();
    stopping.abort();

    const started = startCopy(
      {
        allowPrivateRemote: false,
        log: () => {},
        passwords: vaultOf(async () => {
          passwordsAsked += 1;

          return await Promise.resolve(null);
        }),
        report: async (report) => {
          reports.push(report);

          return await Promise.resolve(null);
        },
      },
      jobOf({ kind: "bridge", login: LOGIN }),
      stopping.signal,
    );

    const answer = await started.accepted;
    await started.running;
    assert.equal(answer instanceof Error ? answer.message : answer, STOPPED_COPY);
    assert.equal(passwordsAsked, 0, "it never began to connect");
    assert.deepEqual(reports, [
      { copy: jobOf({ kind: "remote" }).copy, error: STOPPED_COPY, kind: "finished", rows: [null] },
    ]);
  });
});

describe("a copy the bridge runs", { skip: databaseUrl === undefined }, () => {
  const schema = `bridge_stop_${randomBytes(4).toString("hex")}`;
  let admin: postgres.Sql;

  before(async () => {
    admin = postgres(databaseUrl ?? "", { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
  });

  after(async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end({ timeout: 1 });
  });

  test("stops when its relay stops: nothing written, no connection left, the server told", async () => {
    const { login, password } = endpoint(databaseUrl ?? "");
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

    const started = startCopy(
      {
        allowPrivateRemote: true,
        log: () => {},
        passwords: vaultOf(async () => await Promise.resolve(password)),
        report: async (report) => {
          reports.push(report);

          if (report.kind === "progress" && (report.rows[0] ?? 0) > 0) {
            reported.dispatchEvent(new Event("progress"));
          }

          return await Promise.resolve(null);
        },
      },
      job,
      stopping.signal,
    );

    assert.equal(await started.accepted, "accepted");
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
