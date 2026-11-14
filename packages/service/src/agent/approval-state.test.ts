import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import { sealSecret } from "../crypto/secret-box";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context";
import {
  approvalInputAad,
  approvalResultAad,
  approvalTargetsAad,
  hashApprovalInput,
} from "./approval-requests";
import type { ApprovalState, StoredApproval } from "./approval-state";
import {
  approvability,
  approvalStateAt,
  approvalView,
  requesterOf,
  RUN_DEADLINE_MS,
} from "./approval-state";

const ORG = randomUUID();
const NOW = new Date("2026-11-09T12:00:00Z");

const person = (name: string, role: MemberRole) =>
  sessionWorkspace({ id: `user-${name}`, name }, ORG, role);

const raesKey = (id: string, name: string) =>
  credentialWorkspace({
    key: {
      creatorId: "user-Rae",
      creatorRole: "owner",
      id,
      name,
      organizationId: ORG,
      scope: "admin",
    },
    kind: "api_key",
  });

const owner = person("Rae", "owner");
const admin = person("Ada", "admin");
const member = person("Mo", "member");
const ownersKey = raesKey("key-1", "Rename script");
const copilot = (session: string) =>
  credentialWorkspace({
    agentSessionId: session,
    kind: "agent",
    organizationId: ORG,
    role: "owner",
    sessionKind: "thread",
    userId: "user-Rae",
  });

const RENAME = { name: "Renamed" };

const heldRow = async (
  own: JsonObject = RENAME,
  procedure = "workspace.rename",
): Promise<StoredApproval> => {
  const id = randomUUID();
  return {
    agentSessionId: null,
    byAllowance: false,
    createdAt: new Date(NOW.getTime() - 60_000),
    decidedAt: null,
    decidedByName: null,
    error: null,
    expiresAt: new Date(NOW.getTime() + APPROVAL_TTL_MS),
    id,
    input: await sealSecret(JSON.stringify(own), approvalInputAad(ORG, id)),
    inputHash: hashApprovalInput(own),
    organizationId: ORG,
    outcome: null,
    procedure,
    requesterId: "key-1",
    requesterKind: "api_key",
    requesterLabel: "Rename script",
    requesterScope: null,
    result: null,
    status: "pending",
    summary: "Rename the workspace",
    targets: null,
  };
};

/** Approved and answered `{ done: true }`, sealed as a replay seals it. */
const answeredRow = async (asked: Partial<StoredApproval>): Promise<StoredApproval> => {
  const row = { ...(await heldRow()), ...asked };
  return {
    ...row,
    decidedAt: NOW,
    outcome: "Renamed.",
    result: await sealSecret(JSON.stringify({ done: true }), approvalResultAad(ORG, row.id)),
    status: "approved",
  };
};

const decideOf = (approval: Approval) =>
  approval.status === "pending" ? approval.decide : assert.fail(`${approval.status}, not pending`);

const runOf = (approval: Approval) =>
  approval.status === "approved" ? approval.run : assert.fail(`${approval.status}, not approved`);

describe("an approval's state", () => {
  test("every stored shape reads as exactly one state", async () => {
    const held = await heldRow();
    const decidedAt = new Date(NOW.getTime() - 1000);
    const after = (ms: number) => new Date(decidedAt.getTime() + ms);
    const approved: StoredApproval = { ...held, decidedAt, status: "approved" };
    const answered: StoredApproval = { ...approved, result: "sealed" };
    const running: ApprovalState = { decidedAt, run: { state: "running" }, status: "approved" };
    const succeeded: ApprovalState = {
      decidedAt,
      run: { outcome: null, sealed: "sealed", state: "succeeded" },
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
      const view = await approvalView(owner, row, now, null);
      assert.equal(view.status, expected.status, name);
      assert.equal("decide" in view, expected.status === "pending", `${name}: decide`);
      assert.equal("run" in view, expected.status === "approved", `${name}: run`);
      assert.equal("decidedAt" in view, "decidedAt" in expected, `${name}: decidedAt`);
    }
  });

  test("a decided row without decided_at is a broken row, not a state", async () => {
    const row: StoredApproval = { ...(await heldRow()), status: "approved" };
    assert.throws(() => approvalStateAt(row, NOW), /decided_at/u);
  });

  test("an app's row without the scope it asked with is a broken row, not a requester", async () => {
    const row: StoredApproval = {
      ...(await heldRow()),
      requesterKind: "oauth",
      requesterScope: null,
    };
    assert.throws(() => requesterOf(row), /requester_scope/u);
  });

  test("a card never offers to run what its asker can no longer do, in approve's words", async () => {
    const view = await approvalView(owner, await heldRow(), NOW, "This API key has been revoked.");
    assert.deepEqual(decideOf(view).approve, {
      ok: false,
      reason: "Rename script can't make this change: This API key has been revoked.",
    });
  });

  test("everyone reading an approval reads what it hits; a seal that won't open reads as none", async () => {
    const row = await heldRow();
    const targets = await sealSecret("Acme; not found: 9", approvalTargetsAad(ORG, row.id));
    const sealed = await approvalView(member, { ...row, targets }, NOW, null);
    assert.equal(sealed.targets, "Acme; not found: 9");
    const elsewhere = await sealSecret("Acme", approvalTargetsAad(ORG, randomUUID()));
    const misplaced = await approvalView(member, { ...row, targets: elsewhere }, NOW, null);
    assert.equal(misplaced.targets, null);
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
  test("approve and reject are offered exactly when they'd be accepted, in the words they refuse with", async () => {
    const renamed = await heldRow();
    const other = await heldRow({ name: "Other" });
    const ok: Expected = { ok: true };
    const readBack: Expected = { code: "CONFLICT", reason: READ_BACK };
    const verdicts: [string, WorkspaceContext, StoredApproval, Expected, Expected][] = [
      ["an admin", admin, renamed, ok, ok],
      ["a member", member, renamed, adminsOnly("approve"), adminsOnly("reject")],
      ["a key", ownersKey, renamed, peopleOnly("approve"), peopleOnly("reject")],
      [
        "an admin, on an owner's change",
        admin,
        await heldRow({ confirmName: "Rae's workspace" }, "workspace.delete"),
        {
          code: "FORBIDDEN",
          reason: "You can't approve this change. Only a workspace owner can do this.",
        },
        ok,
      ],
      [
        "a change agents can no longer make",
        owner,
        await heldRow({}, "gone.nowhere"),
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
          input: await sealSecret(
            JSON.stringify({ name: "Swapped" }),
            approvalInputAad(ORG, renamed.id),
          ),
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
          reason: "Copilot via Rae can't make this change: This agent session has ended.",
        },
        ok,
      ],
    ];
    for (const [name, reader, row, approve, reject] of verdicts) {
      const verdict = await approvability(reader, row);
      assert.deepEqual(
        verdict.ok ? { ok: true } : { code: verdict.code, reason: verdict.reason },
        approve,
        name,
      );
      assert.deepEqual(
        decideOf(await approvalView(reader, row, NOW, null)),
        { approve: shown(approve), reject: shown(reject) },
        name,
      );
    }
  });

  test("only the credential that asked reads what it answered; everyone reads its outcome", async () => {
    const byKey = await answeredRow({});
    const byApp = await answeredRow({
      requesterId: "consent-1",
      requesterKind: "oauth",
      requesterScope: "admin",
    });
    const byAgent = await answeredRow({
      agentSessionId: "session-1",
      requesterId: "user-Rae",
      requesterKind: "agent",
    });
    const asker = { outcome: "Renamed.", result: { done: true }, state: "succeeded" };
    const anyoneElse = { outcome: "Renamed.", state: "succeeded" };
    const readers: [string, WorkspaceContext, StoredApproval, object][] = [
      ["the key that asked", ownersKey, byKey, asker],
      [
        "the app that asked",
        credentialWorkspace({
          grant: {
            consentId: "consent-1",
            name: "Claude",
            organizationId: ORG,
            role: "owner",
            scope: "admin",
            userId: "user-Rae",
          },
          kind: "oauth",
        }),
        byApp,
        asker,
      ],
      ["the agent session that asked", copilot("session-1"), byAgent, asker],
      ["the approver", owner, byKey, anyoneElse],
      ["another key", raesKey("key-2", "Other"), byKey, anyoneElse],
      ["another session of the same person", copilot("session-2"), byAgent, anyoneElse],
    ];
    for (const [name, reader, row, expected] of readers) {
      assert.deepEqual(runOf(await approvalView(reader, row, NOW, null)), expected, name);
    }
  });
});
