import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS } from "@repo/contract/approval/approval-schema";
import type { Actor, JsonObject } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import { sealSecret } from "../crypto/secret-box";
import type { AgentSessionRef, WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { approvalInputAad, approvalResultAad, hashApprovalInput } from "./approval-requests";
import type { ApprovalState, StoredApproval } from "./approval-state";
import { approvability, approvalStateAt, approvalView, RUN_DEADLINE_MS } from "./approval-state";

const ORG = randomUUID();
const NOW = new Date("2026-11-09T12:00:00Z");

const readerAs = (
  actor: Actor,
  role: MemberRole,
  { agentSession = null, scope }: { agentSession?: AgentSessionRef | null; scope?: Scope } = {},
): WorkspaceContext =>
  createWorkspaceContext({
    actor,
    agentSession,
    organizationId: ORG,
    role,
    scope,
    userId: actor.type === "api_key" || actor.type === "oauth" ? null : actor.id,
  });

const person = (name: string, role: MemberRole) =>
  readerAs({ id: `user-${name}`, name, type: "user" }, role);

const owner = person("Rae", "owner");
const admin = person("Ada", "admin");
const member = person("Mo", "member");
const ownersKey = readerAs({ id: "key-1", name: "Rename script", type: "api_key" }, "owner", {
  scope: "admin",
});
const copilot = (session: string) =>
  readerAs({ id: "user-Rae", name: "Copilot", type: "agent" }, "owner", {
    agentSession: { id: session, kind: "thread" },
  });

const RENAME = { name: "Renamed" };

const heldRow = (own: JsonObject = RENAME, procedure = "workspace.rename"): StoredApproval => {
  const id = randomUUID();
  return {
    agentSessionId: null,
    createdAt: new Date(NOW.getTime() - 60_000),
    decidedAt: null,
    decidedByName: null,
    error: null,
    expiresAt: new Date(NOW.getTime() + APPROVAL_TTL_MS),
    id,
    input: sealSecret(JSON.stringify(own), approvalInputAad(ORG, id)),
    inputHash: hashApprovalInput(own),
    organizationId: ORG,
    procedure,
    requesterId: "key-1",
    requesterKind: "api_key",
    requesterLabel: "Rename script",
    result: null,
    status: "pending",
    summary: "Rename the workspace",
  };
};

/** Approved and answered `{ done: true }`, sealed as a replay seals it. */
const answeredRow = (asked: Partial<StoredApproval>): StoredApproval => {
  const row = { ...heldRow(), ...asked };
  return {
    ...row,
    decidedAt: NOW,
    result: sealSecret(JSON.stringify({ done: true }), approvalResultAad(ORG, row.id)),
    status: "approved",
  };
};

const decideOf = (approval: Approval) =>
  approval.status === "pending" ? approval.decide : assert.fail(`${approval.status}, not pending`);

const runOf = (approval: Approval) =>
  approval.status === "approved" ? approval.run : assert.fail(`${approval.status}, not approved`);

describe("an approval's state", () => {
  test("every stored shape reads as exactly one state", () => {
    const held = heldRow();
    const decidedAt = new Date(NOW.getTime() - 1000);
    const after = (ms: number) => new Date(decidedAt.getTime() + ms);
    const approved: StoredApproval = { ...held, decidedAt, status: "approved" };
    const answered: StoredApproval = { ...approved, result: "sealed" };
    const running: ApprovalState = { decidedAt, run: { state: "running" }, status: "approved" };
    const succeeded: ApprovalState = {
      decidedAt,
      run: { sealed: "sealed", state: "succeeded" },
      status: "approved",
    };
    const stored: [string, StoredApproval, Date, ApprovalState][] = [
      ["pending", held, NOW, { status: "pending" }],
      ["pending at its time", held, held.expiresAt, { status: "expired" }],
      ["stored expired", { ...held, status: "expired" }, NOW, { status: "expired" }],
      [
        "rejected",
        { ...held, decidedAt, status: "rejected" },
        NOW,
        { decidedAt, status: "rejected" },
      ],
      ["answered", answered, NOW, succeeded],
      [
        "failed",
        { ...approved, error: "Boom" },
        NOW,
        { decidedAt, run: { error: "Boom", state: "failed" }, status: "approved" },
      ],
      ["just approved", approved, decidedAt, running],
      ["a moment before the deadline", approved, after(RUN_DEADLINE_MS - 1), running],
      [
        "past the deadline",
        approved,
        after(RUN_DEADLINE_MS + 1),
        { decidedAt, run: { state: "unknown" }, status: "approved" },
      ],
      ["answered after the deadline", answered, after(RUN_DEADLINE_MS + 1), succeeded],
    ];
    for (const [name, row, now, expected] of stored) {
      assert.deepEqual(approvalStateAt(row, now), expected, name);
      const view = approvalView(owner, row, now);
      assert.equal(view.status, expected.status, name);
      assert.equal("decide" in view, expected.status === "pending", `${name}: decide`);
      assert.equal("run" in view, expected.status === "approved", `${name}: run`);
      assert.equal("decidedAt" in view, "decidedAt" in expected, `${name}: decidedAt`);
    }
  });

  test("a decided row without decided_at is a broken row, not a state", () => {
    assert.throws(() => approvalStateAt({ ...heldRow(), status: "approved" }, NOW), /decided_at/u);
  });
});

type Expected = { ok: true } | { code: "CONFLICT" | "FORBIDDEN"; reason: string };

const READ_BACK = "This approval's change can't be read back as it was asked for, so it can't run.";

const peopleOnly = (verb: "approve" | "reject"): Expected => ({
  code: "FORBIDDEN",
  reason: `A person decides what agents may do that can't be undone: owners and admins ${verb} it in ${AI_SETTINGS_LOCATION}.`,
});

const adminsOnly = (verb: "approve" | "reject"): Expected => ({
  code: "FORBIDDEN",
  reason: `Only workspace owners and admins can ${verb} changes agents ask for. Ask an owner or admin.`,
});

const shown = (expected: Expected) =>
  "ok" in expected ? expected : { ok: false, reason: expected.reason };

describe("deciding an approval", () => {
  test("approve and reject are offered exactly when they'd be accepted, in the words they refuse with", () => {
    const renamed = heldRow();
    const other = heldRow({ name: "Other" });
    const ok: Expected = { ok: true };
    const readBack: Expected = { code: "CONFLICT", reason: READ_BACK };
    const verdicts: [string, WorkspaceContext, StoredApproval, Expected, Expected][] = [
      ["an admin", admin, renamed, ok, ok],
      ["a member", member, renamed, adminsOnly("approve"), adminsOnly("reject")],
      ["a key", ownersKey, renamed, peopleOnly("approve"), peopleOnly("reject")],
      [
        "an admin, on an owner's change",
        admin,
        heldRow({ confirmName: "Rae's workspace" }, "workspace.delete"),
        {
          code: "FORBIDDEN",
          reason: "You can't approve this change. Only a workspace owner can do this.",
        },
        ok,
      ],
      [
        "a change agents can no longer make",
        owner,
        heldRow({}, "gone.nowhere"),
        { code: "CONFLICT", reason: "Agents can no longer make this change, so it can't run." },
        ok,
      ],
      ["an input that won't open", owner, { ...renamed, input: "not an envelope" }, readBack, ok],
      [
        "another hash",
        owner,
        { ...renamed, inputHash: hashApprovalInput({ name: "Something else" }) },
        readBack,
        ok,
      ],
      [
        "another approval's envelope",
        owner,
        { ...renamed, input: other.input, inputHash: other.inputHash },
        readBack,
        ok,
      ],
      [
        "another input under the stored hash",
        owner,
        {
          ...renamed,
          input: sealSecret(JSON.stringify({ name: "Swapped" }), approvalInputAad(ORG, renamed.id)),
        },
        readBack,
        ok,
      ],
      [
        "an agent session that ended",
        owner,
        {
          ...renamed,
          agentSessionId: null,
          requesterId: "user-Rae",
          requesterKind: "agent",
          requesterLabel: "Copilot via Rae",
        },
        {
          code: "CONFLICT",
          reason: "Copilot via Rae can no longer make this change: This agent session has ended.",
        },
        ok,
      ],
    ];
    for (const [name, reader, row, approve, reject] of verdicts) {
      const verdict = approvability(reader, row);
      assert.deepEqual(
        verdict.ok ? { ok: true } : { code: verdict.code, reason: verdict.reason },
        approve,
        name,
      );
      assert.deepEqual(
        decideOf(approvalView(reader, row, NOW)),
        { approve: shown(approve), reject: shown(reject) },
        name,
      );
    }
  });

  test("only the credential that asked reads what it answered", () => {
    const byKey = answeredRow({});
    const byApp = answeredRow({ requesterId: "consent-1", requesterKind: "oauth" });
    const byAgent = answeredRow({
      agentSessionId: "session-1",
      requesterId: "user-Rae",
      requesterKind: "agent",
    });
    const asker = { result: { done: true }, state: "succeeded" };
    const anyoneElse = { state: "succeeded" };
    const readers: [string, WorkspaceContext, StoredApproval, object][] = [
      ["the key that asked", ownersKey, byKey, asker],
      [
        "the app that asked",
        readerAs({ id: "consent-1", name: "Claude", type: "oauth" }, "owner"),
        byApp,
        asker,
      ],
      ["the agent session that asked", copilot("session-1"), byAgent, asker],
      ["the approver", owner, byKey, anyoneElse],
      [
        "another key",
        readerAs({ id: "key-2", name: "Other", type: "api_key" }, "owner"),
        byKey,
        anyoneElse,
      ],
      ["another session of the same person", copilot("session-2"), byAgent, anyoneElse],
    ];
    for (const [name, reader, row, expected] of readers) {
      assert.deepEqual(runOf(approvalView(reader, row, NOW)), expected, name);
    }
  });
});
