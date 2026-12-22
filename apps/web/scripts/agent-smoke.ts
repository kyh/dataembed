import assert from "node:assert/strict";

import { getEventMeta } from "@orpc/client";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";

import { agentSmokeOrigin } from "./env.ts";
import type { Person } from "./smoke/people.ts";
import { api, firstWorkspace, signIn } from "./smoke/people.ts";

const origin = agentSmokeOrigin();
const run = Date.now().toString(36);

const TURN_MS = 300_000;

type EventOf<Kind extends ThreadEvent["kind"]> = Extract<ThreadEvent, { kind: Kind }>;

const ofKind = <Kind extends ThreadEvent["kind"]>(events: readonly ThreadEvent[], kind: Kind) =>
  events.filter((event): event is EventOf<Kind> => event.kind === kind);

const step = (title: string) => {
  console.log(`\n▸ ${title}`);
};

const report = (event: ThreadEvent) => {
  switch (event.kind) {
    case "toolUse": {
      console.log(`  → ${event.name} (${event.runner})`);
      break;
    }

    case "toolResult": {
      switch (event.outcome) {
        case "done":
        case "failed": {
          console.log(`  ← ${event.outcome}: ${event.summary.slice(0, 160)}`);
          break;
        }

        case "stopped": {
          console.log("  ← stopped");
          break;
        }

        case "held": {
          console.log(`  ⏸ approval ${event.approvalId}`);
          break;
        }

        default: {
          const exhaustive: never = event;
          throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
        }
      }

      break;
    }

    case "message": {
      console.log(`  ${event.role}: ${event.text}`);
      break;
    }

    case "error": {
      console.log(`  ! ${event.message}${event.retrying ? " (retrying)" : ""}`);
      break;
    }

    default: {
      break;
    }
  }
};

interface FollowedThread {
  cursor: string | undefined;
  id: string;
  person: Person;
  workspace: string;
}

const endsTurn = (turn: readonly ThreadEvent[], event: ThreadEvent) =>
  event.kind === "status" &&
  event.status !== "running" &&
  ofKind(turn, "status").some((status) => status.status === "running");

const followTurn = async (thread: FollowedThread) => {
  const turn: ThreadEvent[] = [];

  const events = await api(thread.person).threads.events(
    { threadId: thread.id, workspace: thread.workspace },
    {
      context: { retry: Number.POSITIVE_INFINITY },
      lastEventId: thread.cursor,
      signal: AbortSignal.timeout(TURN_MS),
    },
  );

  for await (const event of events) {
    thread.cursor = getEventMeta(event)?.id ?? thread.cursor;

    if (event.kind !== "caughtUp") {
      report(event);
      turn.push(event);

      if (endsTurn(turn, event)) {
        return turn;
      }
    }
  }

  return assert.fail("the thread's events ended before the turn did");
};

const workspaceName = async (person: Person, workspace: string) => {
  const summary = await api(person).workspaces.get({ workspace });

  return summary.workspace.name;
};

const owner = await signIn(origin, `agent-smoke-${run}@dataembed.local`, "Sky Smoke");
const { slug: workspace } = await firstWorkspace(owner);
const named = `Smoke ${run}`;

await api(owner).workspaces.setName({ name: named, workspace });

try {
  step("Start a thread that reads the workspace over MCP");

  const { thread } = await api(owner).threads.start({
    message:
      "What is this workspace called? Look it up with your dataembed tools and answer with its name alone.",
    workspace,
  });

  const followed: FollowedThread = { cursor: undefined, id: thread.id, person: owner, workspace };
  const read = await followTurn(followed);
  const calls = ofKind(read, "toolUse").filter((call) => call.runner === "dataembed");
  assert.ok(calls.length > 0, "the agent called a dataembed tool");

  const answered = new Set(
    ofKind(read, "toolResult")
      .filter((result) => result.outcome === "done")
      .map((result) => result.toolUseId),
  );

  assert.ok(
    calls.some((call) => answered.has(call.id)),
    "a dataembed tool answered",
  );
  assert.ok(
    ofKind(read, "message").some(
      (message) => message.role === "agent" && message.text.includes(named),
    ),
    "the agent answered with the workspace's name",
  );

  step("Ask for a change that can't be undone: it waits as an approval");
  const renamed = `${named} renamed`;
  await api(owner).threads.sendMessage({
    message: `Rename this workspace to "${renamed}".`,
    threadId: thread.id,
    workspace,
  });
  const asked = await followTurn(followed);
  const pending = ofKind(asked, "toolResult").find((result) => result.outcome === "held");
  assert.ok(pending?.outcome === "held", "the rename waits for approval");
  const { approvals } = await api(owner).approvals.list({ status: "pending", workspace });
  assert.ok(
    approvals.some((approval) => approval.id === pending.approvalId),
    "the approval is listed, pending",
  );
  assert.equal(await workspaceName(owner, workspace), named, "nothing changed before approval");

  step("Approve it as the owner: the rename runs");

  const { approval } = await api(owner).approvals.approve({
    approvalId: pending.approvalId,
    workspace,
  });

  assert.equal(
    approval.run.state,
    "succeeded",
    approval.run.state === "failed" ? approval.run.error : undefined,
  );
  assert.equal(await workspaceName(owner, workspace), renamed, "the approved rename ran");
} finally {
  step("Delete the workspace");
  const confirmName = await workspaceName(owner, workspace);
  await api(owner).workspaces.delete({ confirmName, workspace });
}

console.log("\n✓ the agent smoke run passed");
