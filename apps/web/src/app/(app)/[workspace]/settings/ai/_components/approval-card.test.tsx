import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { Approval } from "@repo/contract/approval/approval-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { buttonNamed, click, dialogTitle, mount } from "@repo/ui/test/client-render";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import type { Responding } from "./approval-card.tsx";
import { ApprovalCard } from "./approval-card.tsx";

const asked = {
  affectedRecords: null,
  agentSessionId: null,
  createdAt: "2026-11-09T10:00:00.000Z",
  id: "a1",
  input: { name: "Renamed" },
  procedure: "workspaces.setName",
  requester: { kind: "api_key", label: "Zapier" },
  summary: "Rename the workspace: Renamed",
} as const satisfies Omit<
  Extract<Approval, { status: "pending" }>,
  "decide" | "expiresAt" | "status"
>;

const PENDING: Approval = {
  ...asked,
  decide: { approve: { ok: true }, reject: { ok: true } },
  expiresAt: "2026-11-10T10:00:00.000Z",
  status: "pending",
};

const ALWAYS = "Always allow “Rename the workspace” for Zapier";

const show = async (t: TestContext, approval: Approval, responding: Responding = null) => {
  const pressed: string[] = [];

  const page = await mount(
    <ApprovalCard
      approval={approval}
      responding={responding}
      onAllowOnce={() => {
        pressed.push("allowOnce");
      }}
      onAlwaysAllow={() => {
        pressed.push("alwaysAllow");
      }}
      onDeny={() => {
        pressed.push("deny");
      }}
    />,
  );

  t.onTestFinished(async () => {
    await page.unmount();
  });

  return { container: page.container, pressed };
};

describe("an approval's card in Settings", () => {
  test("a waiting change offers Deny, Always allow and Allow once, each a single click", async (t) => {
    const { container, pressed } = await show(t, PENDING);
    assert.match(container.textContent ?? "", /Runs at once as Zapier, and can't be undone\./u);

    await runInOrder(["Deny", ALWAYS, "Allow once"], async (name) => {
      await click(buttonNamed(name, container));
    });

    assert.deepEqual(pressed, ["deny", "alwaysAllow", "allowOnce"]);
    assert.equal(dialogTitle(), null, "nothing asks to confirm");
  });

  test("a thread's Always allow says it lasts until its thread or job ends", async (t) => {
    const { container } = await show(t, {
      ...PENDING,
      agentSessionId: "s1",
      requester: { kind: "agent_session", label: "Copilot via Rae" },
    });

    assert.match(container.textContent ?? "", /until its thread or job ends/u);
    assert.ok(buttonNamed("Always allow “Rename the workspace” for Copilot via Rae", container));
  });

  test("while one decision is on its way, none can be pressed", async (t) => {
    const { container } = await show(t, PENDING, "alwaysAllow");

    for (const name of ["Deny", ALWAYS, "Allow once"]) {
      const button = buttonNamed(name, container);
      assert.ok(button, name);
      assert.ok(button.disabled || button.getAttribute("aria-disabled") === "true", name);
    }
  });

  test("a change an allowance ran says so; a denied one says who denied it", async (t) => {
    const decided = { decidedAt: "2026-11-09T10:01:00.000Z", decidedByName: "Ada" };

    const ran = await show(t, {
      ...asked,
      ...decided,
      run: { outcome: null, state: "succeeded" },
      status: "allowed",
    });

    assert.match(ran.container.textContent ?? "", /Ran at once, always allowed by Ada/u);
    assert.equal(ran.container.querySelector("button"), null);
    const denied = await show(t, { ...asked, ...decided, status: "rejected" });
    assert.match(denied.container.textContent ?? "", /Denied by Ada/u);
  });
});
