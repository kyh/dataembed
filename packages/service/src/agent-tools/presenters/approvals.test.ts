import "../../testing/test-env.ts";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Approval } from "@repo/contract/approval/approval-schema";
import { z } from "zod";

import { listedApproval } from "./approvals.ts";

const LONG_ANSWER = "x".repeat(1000);

const ranWithLongAnswer = (status: "allowed" | "approved") =>
  ({
    affectedRecords: null,
    agentSessionId: null,
    createdAt: "2026-11-21T00:00:00.000Z",
    decidedAt: "2026-11-21T00:01:00.000Z",
    decidedByName: "Ada",
    id: "5b0f3c1e-8a7d-4f2b-9c6e-1d2a3b4c5d6e",
    input: { object: "deals", recordIds: ["7c9e6679-7425-40de-944b-e07fc1f90ae7"] },
    procedure: "records.delete",
    requester: { kind: "api_key", label: "Importer" },
    run: { outcome: null, result: LONG_ANSWER, state: "succeeded" },
    status,
    summary: "Delete 1 deal",
  }) satisfies Approval;

const listedRun = z.object({
  run: z.object({ result: z.string() }),
  truncated: z.record(z.string(), z.number()),
});

describe("approvals_list", () => {
  for (const status of ["approved", "allowed"] as const) {
    test(`shortens an ${status} run's long answer and names it in truncated`, () => {
      const listed = listedRun.parse(listedApproval(ranWithLongAnswer(status)));

      assert.ok(listed.run.result.length < LONG_ANSWER.length, listed.run.result);
      assert.deepEqual(listed.truncated, { "run.result": LONG_ANSWER.length });
    });
  }
});
