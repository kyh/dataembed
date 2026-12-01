import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EndedJobStatus, Job } from "@repo/contract/job/job-schema";

import { ENDED_JOB_SHOWN_MS, jobVisibilityOf } from "./job-visibility.ts";

const now = Date.parse("2026-11-20T12:00:00.000Z");

const fields = {
  budgetCents: 200,
  costCents: 40,
  createdAt: "2026-11-20T08:00:00.000Z",
  id: "job-1",
  kind: "fill",
  objectId: "companies",
  progress: { done: 200, total: 500 },
  startedBy: "Ada",
  title: "Fill Industry",
} as const;

const endedAgo = (status: EndedJobStatus, ms: number) =>
  ({ ...fields, endedAt: new Date(now - ms).toISOString(), status }) satisfies Job;

describe("jobVisibilityOf", () => {
  test("a job at work shows at work, dismissed or not", () => {
    const running = { ...fields, canCancel: true, status: "running" } satisfies Job;
    const stopping = { ...fields, status: "stopping" } satisfies Job;
    const dismissed = new Set([fields.id]);

    assert.deepEqual(
      [running, stopping].map((job) => jobVisibilityOf(job, dismissed, now)),
      ["atWork", "atWork"],
    );
  });

  test("every way a job ends shows for a day after it ends, though no one here saw it run", () => {
    assert.deepEqual(
      (["done", "cancelled", "outOfBudget", "failed"] as const).map((status) =>
        jobVisibilityOf(endedAgo(status, 60_000), new Set(), now),
      ),
      ["ended", "ended", "ended", "ended"],
    );
  });

  test("an ended job hides once its day is up", () => {
    assert.equal(
      jobVisibilityOf(endedAgo("failed", ENDED_JOB_SHOWN_MS - 1), new Set(), now),
      "ended",
    );
    assert.equal(jobVisibilityOf(endedAgo("failed", ENDED_JOB_SHOWN_MS), new Set(), now), "hidden");
  });

  test("an ended job this viewer dismissed hides, and another job stays", () => {
    const dismissed = new Set(["job-2"]);

    assert.equal(
      jobVisibilityOf({ ...endedAgo("done", 0), id: "job-2" }, dismissed, now),
      "hidden",
    );
    assert.equal(jobVisibilityOf(endedAgo("done", 0), dismissed, now), "ended");
  });
});
