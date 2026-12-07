import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { TestConnectionResult } from "@repo/contract/data-source/data-source-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";

import { sealSecret } from "../crypto/secret-box.ts";
import { connectionError } from "../postgres/errors.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { violatesCheck } from "../testing/errors.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import type { DataSourceRow } from "./data-source-dto.ts";
import {
  healthOf,
  MISMATCH_RESYNC_MS,
  saveHealth,
  STALE_SYNC_MS,
  startSync,
} from "./source-health.ts";

const BORN = new Date("2026-01-01T00:00:00.000Z");
const NOW = new Date("2026-01-01T01:00:00.000Z");
const minutesBefore = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const rowOf = (overrides: Partial<DataSourceRow> = {}) =>
  ({
    accessMode: "read_write",
    bridgeId: null,
    checkedAt: BORN,
    connection: {},
    connectionError: null,
    connectionErrorKind: null,
    createdAt: BORN,
    id: "00000000-0000-4000-8000-0000000000d5",
    introspectedAt: null,
    name: "Warehouse",
    nameKey: "warehouse",
    sampleBuiltAt: null,
    schemas: ["public"],
    connectionVersion: 1,
    secrets: null,
    syncClaimedAt: null,
    syncError: null,
    syncFailedAt: null,
    updatedAt: BORN,
    workspaceId: "00000000-0000-4000-8000-0000000000a1",
    ...overrides,
  }) satisfies DataSourceRow;

after(async () => {
  await closeTestPools();
});

describe("a source's health verdict", () => {
  test("a source just connected is ok", async () => {
    assert.deepEqual(await healthOf(rowOf(), NOW), { state: "ok" });
  });

  test("a failed check says when, why and what kind", async () => {
    const row = rowOf({ connectionError: "Wrong password.", connectionErrorKind: "auth" });
    assert.deepEqual(await healthOf(row, NOW), {
      at: BORN.toISOString(),
      kind: "auth",
      message: "Wrong password.",
      state: "connection_failed",
    });
  });

  test("a claim is syncing until its lease runs out, then the last outcome shows", async () => {
    const claimed = minutesBefore(1);
    assert.deepEqual(await healthOf(rowOf({ syncClaimedAt: claimed }), NOW), {
      since: claimed.toISOString(),
      state: "syncing",
    });
    const failedAt = minutesBefore(10);

    const crashed = rowOf({
      syncClaimedAt: new Date(NOW.getTime() - STALE_SYNC_MS - 1000),
      syncError: "Its tables couldn't be read.",
      syncFailedAt: failedAt,
    });

    assert.deepEqual(await healthOf(crashed, NOW), {
      at: failedAt.toISOString(),
      message: "Its tables couldn't be read.",
      state: "sync_failed",
    });
  });

  test("the worst cause shows first", async () => {
    const causes: Partial<DataSourceRow>[] = [
      { secrets: await sealSecret("{}", "another source") },
      { connectionError: "Refused.", connectionErrorKind: "unreachable" },
      { syncClaimedAt: minutesBefore(1) },
      { syncError: "Its tables couldn't be read.", syncFailedAt: minutesBefore(2) },
    ];

    const verdicts = await Promise.all(
      causes.map(async (_, index) => {
        const merged: Partial<DataSourceRow> = {};

        for (const cause of causes.slice(index)) {
          Object.assign(merged, cause);
        }

        return await healthOf(rowOf(merged), NOW);
      }),
    );

    assert.deepEqual(
      verdicts.map((health) => health.state),
      ["credentials_unreadable", "connection_failed", "syncing", "sync_failed"],
    );
  });
});

describe("recording a source's health", { skip: dbSuiteSkip }, () => {
  let owner: TestWorkspace;
  let id: string;

  const stored = async () => {
    const row = await db.query.dataSources.findFirst({ where: { id } });
    assert.ok(row);

    return row;
  };

  const stateNow = async () => {
    const health = await healthOf(await stored());

    return health.state;
  };

  const refused: TestConnectionResult = { kind: "unreachable", message: "Refused.", ok: false };

  const claim = async () => {
    const attempt = await startSync(await stored(), "asked");
    assert.ok(attempt);

    return attempt;
  };

  const failSync = async (cause: unknown) => {
    const { source, startedAt } = await claim();

    return await saveHealth(source, { cause, kind: "syncFailed", startedAt });
  };

  const syncErrorAfter = async (cause: unknown) => {
    await failSync(cause);
    const { syncError } = await stored();

    return syncError;
  };

  const reset = (readAgo: number) =>
    db
      .update(dataSources)
      .set({
        connectionError: null,
        connectionErrorKind: null,
        introspectedAt: new Date(Date.now() - readAgo),
        syncClaimedAt: null,
        syncError: null,
        syncFailedAt: null,
      })
      .where(eq(dataSources.id, id));

  before(async () => {
    owner = await createTestWorkspace();

    const [row] = await db
      .insert(dataSources)
      .values({
        connection: {},
        name: "Warehouse",
        nameKey: "warehouse",
        workspaceId: owner.workspaceId,
      })
      .returning();

    assert.ok(row);
    ({ id } = row);
  });

  after(async () => {
    await owner.remove();
  });

  test("each cause is recorded and cleared on its own; a committed sync clears both", async () => {
    await reset(0);
    const source = await stored();
    const passed: TestConnectionResult = { ok: true, server: "PostgreSQL 16", warnings: [] };

    await saveHealth(source, { kind: "checked", result: refused });
    assert.equal(await stateNow(), "connection_failed");
    await failSync(new Error("x"));
    await saveHealth(source, { kind: "checked", result: passed });
    assert.equal(await stateNow(), "sync_failed", "a passing check leaves the failed sync");

    await saveHealth(source, { kind: "checked", result: refused });
    const attempt = await claim();
    await saveHealth(attempt.source, { kind: "synced", startedAt: attempt.startedAt });
    assert.equal(await stateNow(), "ok");
  });

  test("a failed sync keeps a client-safe message", async () => {
    await reset(0);
    assert.equal(
      await syncErrorAfter(new ORPCError("BAD_REQUEST", { message: "No such schema." })),
      "No such schema.",
    );
    assert.equal(
      await syncErrorAfter(new Error("connect ECONNREFUSED 10.0.0.7:5432")),
      "Its tables couldn't be read. Sync it to try again.",
    );
  });

  test("a bridge's absence is never recorded", async () => {
    await reset(0);
    const original = await stored();
    const away = "Warehouse is on Kim's MacBook, which is offline.";

    assert.equal(
      await saveHealth(original, {
        kind: "checked",
        result: { kind: "bridge_offline", message: away, ok: false },
      }),
      false,
    );

    const checked = await stored();
    assert.deepEqual(
      [checked.checkedAt, checked.connectionError, checked.connectionErrorKind],
      [original.checkedAt, null, null],
    );

    await failSync(connectionError("bridge_offline", away));
    const synced = await stored();
    assert.deepEqual(
      [synced.syncError, synced.syncFailedAt, synced.syncClaimedAt],
      [null, null, null],
    );
    assert.equal(await stateNow(), "ok");

    await failSync(new ORPCError("BAD_REQUEST", { message: "No such schema." }));
    await failSync(connectionError("bridge_offline", away));
    const { syncError } = await stored();
    assert.equal(syncError, "No such schema.", "an earlier real failure stands");
  });

  test("evidence gathered under a replaced connection is dropped", async () => {
    await reset(60_000);
    const { source: earlier, startedAt } = await claim();
    const replaced = { ...earlier, connectionVersion: earlier.connectionVersion - 1 };
    await saveHealth(replaced, { kind: "checked", result: refused });
    assert.equal(await saveHealth(replaced, { kind: "synced", startedAt }), false);
    await saveHealth(replaced, { cause: new Error("x"), kind: "syncFailed", startedAt });
    const later = await stored();
    assert.deepEqual(
      [later.checkedAt, later.connectionError, later.introspectedAt, later.syncError],
      [earlier.checkedAt, null, earlier.introspectedAt, null],
    );
  });

  test("of the requests that find a source due at once, one claims it", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    const due = await stored();

    const attempts = await Promise.all(
      Array.from({ length: 5 }, async () => await startSync(due, "listed")),
    );

    assert.equal(attempts.filter((attempt) => attempt !== null).length, 1);
    assert.equal(await startSync(await stored(), "listed"), null, "claimed is not due");

    await reset(60_000);
    assert.equal(await startSync(await stored(), "listed"), null, "read recently is not due");
  });

  test("a failure backs off like a success; asking always claims", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    await failSync(new Error("x"));
    assert.equal(await startSync(await stored(), "mismatch"), null);

    await db
      .update(dataSources)
      .set({ syncFailedAt: new Date(Date.now() - MISMATCH_RESYNC_MS - 1000) })
      .where(eq(dataSources.id, id));
    const claimed = await startSync(await stored(), "mismatch");
    assert.ok(claimed);
    const asked = await startSync(claimed.source, "asked");
    assert.ok(asked, "asking claims even while another sync holds the claim");
  });

  test("a committed sync is dated from its start and ends the claim", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    const attempt = await startSync(await stored(), "asked");
    assert.ok(attempt);
    assert.equal(await stateNow(), "syncing");
    await saveHealth(attempt.source, { kind: "synced", startedAt: attempt.startedAt });
    const synced = await stored();
    assert.deepEqual(
      [synced.introspectedAt?.getTime(), synced.syncClaimedAt],
      [attempt.startedAt.getTime(), null],
    );
  });

  test("a sync's outcome is dropped once a sync claimed after it has committed", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    const first = await claim();
    const second = await claim();
    assert.ok(second.startedAt > first.startedAt, "a later claim is a later moment");
    assert.equal(
      await saveHealth(second.source, { kind: "synced", startedAt: second.startedAt }),
      true,
    );
    assert.equal(
      await saveHealth(first.source, { kind: "synced", startedAt: first.startedAt }),
      false,
    );
    assert.equal(
      await saveHealth(first.source, {
        cause: new Error("x"),
        kind: "syncFailed",
        startedAt: first.startedAt,
      }),
      false,
    );
    const synced = await stored();
    assert.equal(synced.introspectedAt?.getTime(), second.startedAt.getTime());
    assert.equal(await stateNow(), "ok");
  });

  test("an earlier sync that ends first is recorded, and leaves the later sync's claim standing", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    const first = await claim();
    const second = await claim();
    assert.equal(
      await saveHealth(first.source, { kind: "synced", startedAt: first.startedAt }),
      true,
    );
    assert.equal(await stateNow(), "syncing", "the later claim still holds");
    assert.equal(
      await saveHealth(second.source, { kind: "synced", startedAt: second.startedAt }),
      true,
    );
    assert.equal(await stateNow(), "ok");
  });

  test("a later sync's failure stands through an earlier sync's commit, and through its failure", async () => {
    await reset(STALE_SYNC_MS + 60_000);
    const first = await claim();
    const second = await claim();

    const failed = async (attempt: typeof first, reason: string) =>
      await saveHealth(attempt.source, {
        cause: new ORPCError("BAD_GATEWAY", { message: reason }),
        kind: "syncFailed",
        startedAt: attempt.startedAt,
      });

    assert.equal(await failed(second, "The later read failed."), true);
    assert.equal(await failed(first, "The earlier read failed."), false);
    assert.equal(
      await saveHealth(first.source, { kind: "synced", startedAt: first.startedAt }),
      true,
      "the earlier sync's tables are still the newest read",
    );
    const health = await healthOf(await stored());
    assert.deepEqual(
      [health.state, health.state === "sync_failed" ? health.message : null],
      ["sync_failed", "The later read failed."],
    );
    const third = await claim();
    await saveHealth(third.source, { kind: "synced", startedAt: third.startedAt });
    assert.equal(await stateNow(), "ok");
  });

  test("a claim is later than the last sync that committed, whatever this server's clock says", async () => {
    const ahead = new Date(Date.now() + 60 * 60_000);
    await db
      .update(dataSources)
      .set({ introspectedAt: ahead, syncClaimedAt: null, syncFailedAt: null })
      .where(eq(dataSources.id, id));
    const attempt = await startSync(await stored(), "asked");
    assert.ok(attempt);
    assert.ok(attempt.startedAt > ahead);
    assert.equal(
      await saveHealth(attempt.source, { kind: "synced", startedAt: attempt.startedAt }),
      true,
    );
  });

  test("a cause can't be stored half written", async () => {
    await reset(0);
    await assert.rejects(
      db.update(dataSources).set({ connectionError: "Refused." }).where(eq(dataSources.id, id)),
      violatesCheck(),
    );
    await assert.rejects(
      db.update(dataSources).set({ syncError: "Failed." }).where(eq(dataSources.id, id)),
      violatesCheck(),
    );
  });
});
