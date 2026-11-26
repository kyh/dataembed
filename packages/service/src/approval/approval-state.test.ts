import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS, hasRun } from "@repo/contract/approval/approval-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { createSecretBox, sealSecret } from "../crypto/secret-box";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context";
import {
  approvalAffectedRecordsAad,
  approvalInputAad,
  approvalResultAad,
  hashApprovalInput,
} from "./approval-requests";
import type { ApprovalState, StoredApproval } from "./approval-state";
import {
  approvability,
  approvalStateAt,
  requesterOf,
  RUN_DEADLINE_MS,
  toApproval,
} from "./approval-state";

const WORKSPACE_ID = randomUUID();
const NOW = new Date("2026-11-09T12:00:00Z");

const person = (name: string, role: MemberRole) =>
  sessionWorkspace({ id: `user-${name}`, name }, WORKSPACE_ID, role);

const raesKey = (id: string, name: string) =>
  credentialWorkspace({
    key: {
      creatorId: "user-Rae",
      creatorRole: "owner",
      id,
      name,
      scope: "admin",
      workspaceId: WORKSPACE_ID,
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
    kind: "agent_session",
    role: "owner",
    scope: null,
    sessionKind: "thread",
    userId: "user-Rae",
    workspaceId: WORKSPACE_ID,
  });

const RENAME = { name: "Renamed" };

const heldRow = async (own: JsonObject = RENAME, procedure = "workspaces.setName") => {
  const id = randomUUID();

  return {
    affectedRecords: null,
    agentSessionId: null,
    apiKeyId: "key-1",
    connectedAppId: null,
    createdAt: new Date(NOW.getTime() - 60_000),
    decidedAt: null,
    decidedByName: null,
    error: null,
    expiresAt: new Date(NOW.getTime() + APPROVAL_TTL_MS),
    id,
    input: await sealSecret(JSON.stringify(own), approvalInputAad(WORKSPACE_ID, id)),
    inputHash: hashApprovalInput(own),
    outcome: null,
    procedure,
    requesterKind: "api_key",
    requesterLabel: "Rename script",
    requesterScope: null,
    result: null,
    status: "pending",
    summary: "Rename the workspace",
    userId: null,
    workspaceId: WORKSPACE_ID,
  } satisfies StoredApproval;
};

const answeredRow = async (asked: Partial<StoredApproval>) => {
  const row = { ...(await heldRow()), ...asked };

  return {
    ...row,
    decidedAt: NOW,
    outcome: "Renamed.",
    result: await sealSecret(
      JSON.stringify({ done: true }),
      approvalResultAad(WORKSPACE_ID, row.id),
    ),
    status: "approved",
  } satisfies StoredApproval;
};

const decideOf = (approval: Approval) =>
  approval.status === "pending" ? approval.decide : assert.fail(`${approval.status}, not pending`);

const runOf = (approval: Approval) =>
  hasRun(approval) ? approval.run : assert.fail(`${approval.status}, not run`);

describe("an approval's state", () => {
  test("every stored shape reads as exactly one state", async () => {
    const held = await heldRow();
    const decidedAt = new Date(NOW.getTime() - 1000);
    const after = (ms: number) => new Date(decidedAt.getTime() + ms);
    const approved: StoredApproval = { ...held, decidedAt, status: "approved" };
    const sealed = await sealSecret("{}", approvalResultAad(WORKSPACE_ID, held.id));
    const answered: StoredApproval = { ...approved, result: sealed };
    const running: ApprovalState = { decidedAt, run: { state: "running" }, status: "approved" };

    const succeeded: ApprovalState = {
      decidedAt,
      run: { outcome: null, sealed, state: "succeeded" },
      status: "approved",
    };

    const stored: [string, StoredApproval, Date, ApprovalState][] = [
      ["pending", held, NOW, { status: "pending" }],
      ["pending at its time", held, held.expiresAt, { status: "expired" }],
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
      [
        "run under an allowance",
        { ...answered, status: "allowed" },
        NOW,
        { ...succeeded, status: "allowed" },
      ],
    ];

    for (const [name, row, now, expected] of stored) {
      assert.deepEqual(approvalStateAt(row, now), expected, name);
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const view = await toApproval(owner, row, now, null);
      assert.equal(view.status, expected.status, name);
      assert.equal("decide" in view, expected.status === "pending", `${name}: decide`);
      assert.equal("run" in view, "run" in expected, `${name}: run`);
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
      requesterKind: "connected_app",
      requesterScope: null,
    };

    assert.throws(() => requesterOf(row), /requester_scope/u);
  });

  test("a card never offers to run what its asker can no longer do, in approve's words", async () => {
    const view = await toApproval(owner, await heldRow(), NOW, "This API key has been revoked.");
    assert.deepEqual(decideOf(view).approve, {
      ok: false,
      reason: "Rename script can't make this change: This API key has been revoked.",
    });
  });

  test("everyone reading an approval reads what it hits; a seal that won't open reads as none", async () => {
    const row = await heldRow();

    const affectedRecords = await sealSecret(
      "Acme; not found: 9",
      approvalAffectedRecordsAad(WORKSPACE_ID, row.id),
    );

    const sealed = await toApproval(member, { ...row, affectedRecords }, NOW, null);
    assert.equal(sealed.affectedRecords, "Acme; not found: 9");

    const elsewhere = await sealSecret(
      "Acme",
      approvalAffectedRecordsAad(WORKSPACE_ID, randomUUID()),
    );

    const misplaced = await toApproval(member, { ...row, affectedRecords: elsewhere }, NOW, null);
    assert.equal(misplaced.affectedRecords, null);
  });
});

type Expected = { ok: true } | { code: "CONFLICT" | "FORBIDDEN"; reason: string };

const READ_BACK = "This approval's change can't be read back as it was asked for, so it can't run.";

const PEOPLE_ONLY: Expected = {
  code: "FORBIDDEN",
  reason: `A person decides what agents may do: owners and admins approve or reject held changes and revoke allowances in ${AI_SETTINGS_LOCATION}.`,
};

const adminsOnly = (verb: "approve" | "reject") =>
  ({
    code: "FORBIDDEN",
    reason: `Only workspace owners and admins can ${verb} changes agents ask for. Ask an owner or admin.`,
  }) satisfies Expected;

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
      ["a key", ownersKey, renamed, PEOPLE_ONLY, PEOPLE_ONLY],
      [
        "an admin, on an owner's change",
        admin,
        await heldRow({ confirmName: "Rae's workspace" }, "workspaces.delete"),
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
      [
        "an input sealed under a key no longer held",
        owner,
        {
          ...renamed,
          input: await createSecretBox({
            authSecret: undefined,
            dataEncryptionKey: randomBytes(32).toString("base64"),
          }).seal(JSON.stringify(RENAME), approvalInputAad(WORKSPACE_ID, renamed.id)),
        },
        readBack,
        ok,
      ],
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
            approvalInputAad(WORKSPACE_ID, renamed.id),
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
          apiKeyId: null,
          requesterKind: "agent_session",
          requesterLabel: "Copilot via Rae",
          userId: "user-Rae",
        },
        {
          code: "CONFLICT",
          reason: "Copilot via Rae can't make this change: This agent session has ended.",
        },
        ok,
      ],
      [
        "a key that was deleted",
        owner,
        { ...renamed, apiKeyId: null },
        {
          code: "CONFLICT",
          reason: "Rename script can't make this change: This API key no longer exists.",
        },
        ok,
      ],
      [
        "a connected app that was revoked",
        owner,
        {
          ...renamed,
          apiKeyId: null,
          requesterKind: "connected_app",
          requesterLabel: "Claude",
          requesterScope: "admin",
        },
        {
          code: "CONFLICT",
          reason:
            "Claude can't make this change: This connected app was revoked. Connect it again.",
        },
        ok,
      ],
    ];

    for (const [name, reader, row, approve, reject] of verdicts) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      const verdict = await approvability(reader, row);
      assert.deepEqual(
        verdict.ok ? { ok: true } : { code: verdict.code, reason: verdict.reason },
        approve,
        name,
      );
      assert.deepEqual(
        // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
        decideOf(await toApproval(reader, row, NOW, null)),
        { approve: shown(approve), reject: shown(reject) },
        name,
      );
    }
  });

  test("only the credential that asked reads what it answered; everyone reads its outcome", async () => {
    const byKey = await answeredRow({});

    const byApp = await answeredRow({
      apiKeyId: null,
      connectedAppId: "app-1",
      requesterKind: "connected_app",
      requesterScope: "admin",
    });

    const byAgent = await answeredRow({
      agentSessionId: "session-1",
      apiKeyId: null,
      requesterKind: "agent_session",
      userId: "user-Rae",
    });

    const asker = { outcome: "Renamed.", result: { done: true }, state: "succeeded" };
    const anyoneElse = { outcome: "Renamed.", state: "succeeded" };

    const readers: [string, WorkspaceContext, StoredApproval, object][] = [
      ["the key that asked", ownersKey, byKey, asker],
      [
        "the app that asked",
        credentialWorkspace({
          grant: {
            connectedAppId: "app-1",
            name: "Claude",
            role: "owner",
            scope: "admin",
            userId: "user-Rae",
            workspaceId: WORKSPACE_ID,
          },
          kind: "connected_app",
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      assert.deepEqual(runOf(await toApproval(reader, row, NOW, null)), expected, name);
    }
  });
});
