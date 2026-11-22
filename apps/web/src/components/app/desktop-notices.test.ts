import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import type { Approval } from "@repo/contract/approval/approval-schema";
import type { Job } from "@repo/contract/job/job-schema";

import { NOTICE_LIMITS } from "@/lib/desktop-bridge";

import { approvalNotice, endedRuns, freshSince, runNotice } from "./desktop-notices";

const verdict = { ok: true } as const;

const waiting = (id: string, summary: string) =>
  ({
    agentSessionId: null,
    createdAt: "2026-11-22T10:00:00.000Z",
    decide: { approve: verdict, reject: verdict },
    expiresAt: "2026-11-23T10:00:00.000Z",
    id,
    input: null,
    procedure: "records.delete",
    requester: { kind: "api_key", label: "Nightly sync" },
    status: "pending",
    summary,
    affectedRecords: null,
  }) satisfies Approval;

const job = (id: string, kind: Job["kind"], status: "done" | "failed" | "cancelled") =>
  ({
    budgetCents: 100,
    costCents: 4,
    createdAt: "2026-11-22T10:00:00.000Z",
    endedAt: "2026-11-22T10:01:00.000Z",
    id,
    kind,
    objectId: null,
    progress: { done: 1, total: 1 },
    startedBy: null,
    status,
    title: "Enrich new deals",
  }) satisfies Job;

describe("what the Mac app is asked to notify", () => {
  test("an approval opens the approvals in AI settings, once by its id", () => {
    assert.deepEqual(approvalNotice("acme", waiting("a1", "Delete 3 deals")), {
      body: "Delete 3 deals, asked by Nightly sync",
      path: "/acme/settings/ai#approvals",
      tag: "approval:a1",
      title: "Waiting for your approval",
    });
  });

  test("a long summary is clipped to what the shell takes, on one line", () => {
    const notice = approvalNotice("acme", waiting("a1", `Delete\n${"x".repeat(500)}`));

    assert.equal(notice.body.length, NOTICE_LIMITS.body);
    assert.ok(notice.body.startsWith("Delete x"));
    assert.ok(notice.body.endsWith("…"));
  });

  test("only an automation's run that ended on its own is worth one", () => {
    const runs = endedRuns([
      job("r1", "automation", "done"),
      job("r2", "automation", "failed"),
      job("r3", "automation", "cancelled"),
      job("f1", "fill", "done"),
    ]);

    assert.deepEqual(
      runs.map((run) => runNotice("acme", run)),
      [
        {
          body: "Enrich new deals",
          path: "/acme/settings/ai#automations",
          tag: "run:r1",
          title: "Automation run finished",
        },
        {
          body: "Enrich new deals",
          path: "/acme/settings/ai#automations",
          tag: "run:r2",
          title: "Automation run failed",
        },
      ],
    );
  });

  test("the first look only learns what is there; later ones find what is new", () => {
    const items = [{ id: "a" }, { id: "b" }];

    assert.deepEqual(freshSince(undefined, items), []);
    assert.deepEqual(freshSince(["a"], items), [{ id: "b" }]);
    assert.deepEqual(freshSince(["a", "b"], items), []);
  });

  test("the limits are the shell's", () => {
    const shell = readFileSync(
      new URL("../../../../desktop/src-tauri/src/notify.rs", import.meta.url),
      "utf-8",
    );

    assert.ok(shell.includes(`const TITLE_MAX: usize = ${NOTICE_LIMITS.title};`));
    assert.ok(shell.includes(`const BODY_MAX: usize = ${NOTICE_LIMITS.body};`));
    assert.ok(shell.includes(`const TAG_MAX: usize = ${NOTICE_LIMITS.tag};`));
  });
});
