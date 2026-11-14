/**
 * One real copilot thread, through an approval. Spends real tokens and needs the AI Gateway
 * (docs/operations/development.md, "The agent"), so only its owner runs it, by hand; never CI.
 *
 *   pnpm -F web dev
 *   pnpm agent:smoke
 */
import assert from "node:assert/strict";

import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import {
  THREAD_EVENTS_READY,
  threadEventSchema,
  threadEventsPath,
} from "@repo/contract/agent/thread-event-schema";
import { z } from "zod";

import type { Person } from "./mcp-e2e/people";
import { browserFetch, firstWorkspace, rpcOk, signUp } from "./mcp-e2e/people";
import { workspaceOf } from "./mcp-e2e/shapes";

const origin = process.env.AGENT_SMOKE_ORIGIN ?? "http://localhost:3000";
const run = Date.now().toString(36);

const TURN_MS = 300_000;

const summaryOf = z.object({ workspace: z.object({ name: z.string() }) });
const threadOf = z.object({ thread: z.object({ id: z.string() }) });
const approvalOf = z.object({ approval: z.object({ id: z.string(), status: z.string() }) });
const approvalsOf = z.object({ approvals: z.array(approvalOf.shape.approval) });
const deletedOf = z.object({ deleted: z.literal(true) });

type EventOf<Kind extends ThreadEvent["kind"]> = Extract<ThreadEvent, { kind: Kind }>;

const ofKind = <Kind extends ThreadEvent["kind"]>(
  events: readonly ThreadEvent[],
  kind: Kind,
): EventOf<Kind>[] => events.filter((event): event is EventOf<Kind> => event.kind === kind);

const step = (title: string) => console.log(`\n▸ ${title}`);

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
          throw event satisfies never;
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

const threadEventsOf = async function* threadEventsOf(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ThreadEvent> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true });
    const frames = buffered.split("\n\n");
    buffered = frames.pop() ?? "";
    for (const frame of frames) {
      const lines = frame.split("\n");
      const data = lines.find((line) => line.startsWith("data: "));
      if (data !== undefined && !lines.includes(`event: ${THREAD_EVENTS_READY}`)) {
        yield threadEventSchema.parse(JSON.parse(data.slice("data: ".length)));
      }
    }
  }
};

interface FollowedThread {
  /** The last recorded event received, which a reconnect resumes after. */
  cursor: string | null;
  id: string;
  person: Person;
  workspace: string;
}

/** A turn ends where the agent stops (or the session ends) after it started working. */
const endsTurn = (turn: readonly ThreadEvent[], event: ThreadEvent) =>
  event.kind === "status" &&
  event.status !== "running" &&
  ofKind(turn, "status").some((status) => status.status === "running");

/** The relay closes every few minutes: resumes from the cursor until the turn ends. */
const listen = async (
  thread: FollowedThread,
  turn: ThreadEvent[],
  signal: AbortSignal,
): Promise<ThreadEvent[]> => {
  const headers = new Headers({ accept: "text/event-stream" });
  if (thread.cursor !== null) {
    headers.set("last-event-id", thread.cursor);
  }
  const response = await browserFetch(
    thread.person,
    threadEventsPath(thread.workspace, thread.id),
    {
      headers,
      signal,
    },
  );
  assert.equal(response.status, 200, `the thread's events: ${response.status}`);
  assert.ok(response.body, "the thread's events have a body");
  for await (const event of threadEventsOf(response.body)) {
    if ("id" in event) {
      thread.cursor = event.id;
    }
    report(event);
    turn.push(event);
    if (endsTurn(turn, event)) {
      return turn;
    }
  }
  return listen(thread, turn, signal);
};

const followTurn = (thread: FollowedThread) => listen(thread, [], AbortSignal.timeout(TURN_MS));

const workspaceName = async (person: Person, workspace: string) => {
  const summary = await rpcOk(person, "workspace/get", {}, summaryOf, workspace);
  return summary.workspace.name;
};

const owner = await signUp(origin, `agent-smoke-${run}@dataembed.local`, "Sky Smoke");
const { slug: workspace } = await firstWorkspace(owner);
const named = `Smoke ${run}`;
await rpcOk(owner, "workspace/rename", { name: named }, workspaceOf, workspace);

try {
  step("Start a thread that reads the workspace over MCP");
  const { thread } = await rpcOk(
    owner,
    "agent/start",
    {
      message:
        "What is this workspace called? Look it up with your dataembed tools and answer with its name alone.",
    },
    threadOf,
    workspace,
  );
  const followed: FollowedThread = { cursor: null, id: thread.id, person: owner, workspace };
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
  await rpcOk(
    owner,
    "agent/sendMessage",
    { message: `Rename this workspace to "${renamed}".`, thread: thread.id },
    threadOf,
    workspace,
  );
  const asked = await followTurn(followed);
  const pending = ofKind(asked, "toolResult").find((result) => result.outcome === "held");
  assert.ok(pending?.outcome === "held", "the rename waits for approval");
  const { approvals } = await rpcOk(
    owner,
    "approvals/list",
    { status: "pending" },
    approvalsOf,
    workspace,
  );
  assert.ok(
    approvals.some((approval) => approval.id === pending.approvalId),
    "the approval is listed, pending",
  );
  assert.equal(await workspaceName(owner, workspace), named, "nothing changed before approval");

  step("Approve it as the owner: the rename runs");
  const { approval } = await rpcOk(
    owner,
    "approvals/approve",
    { approval: pending.approvalId },
    approvalOf,
    workspace,
  );
  assert.equal(approval.status, "approved");
  assert.equal(await workspaceName(owner, workspace), renamed, "the approved rename ran");
} finally {
  step("Delete the workspace");
  const confirmName = await workspaceName(owner, workspace);
  await rpcOk(owner, "workspace/delete", { confirmName }, deletedOf, workspace);
}

console.log("\n✓ the agent smoke run passed");
