/**
 * The agent smoke run: one copilot thread against the real Claude Managed Agents, end to end. The
 * agent reads the workspace over our MCP server, asks for a change that can't be undone, which
 * waits as an approval, and the owner approves it. It spends real tokens and needs the agent set
 * up (AGENTS.md "The agent"), so only the agent's owner runs it, by hand, and CI never does.
 *
 * The platform calls our MCP server from Anthropic's side, so the dev server needs a public
 * address: a tunnel to it in `AGENT_MCP_ORIGIN`. Start it, then run this:
 *
 *   pnpm -F web dev
 *   pnpm agent:smoke
 *
 * `AGENT_SMOKE_ORIGIN` names the dev server (default http://localhost:3000). The run signs up one
 * person and ends by deleting the workspace it built, which ends its thread with it.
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
import { browserFetch, rpcOk, signUp } from "./mcp-e2e/people";
import { workspaceOf } from "./mcp-e2e/shapes";

const origin = process.env.AGENT_SMOKE_ORIGIN ?? "http://localhost:3000";
const run = Date.now().toString(36);

/** How long the agent gets to finish a turn. */
const TURN_MS = 300_000;

const membershipsOf = z.object({
  workspaces: z.array(z.object({ slug: z.string() })),
});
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
      console.log(`  ← ${event.isError ? "error: " : ""}${event.summary.slice(0, 160)}`);
      break;
    }
    case "approvalPending": {
      console.log(`  ⏸ approval ${event.approvalId}`);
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

/**
 * The thread's events from its cursor until the agent's turn ends; when the relay closes first
 * (it does every few minutes), again from where it stopped.
 */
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

/** The events of the agent's turn after a message, each reported as it comes. */
const followTurn = (thread: FollowedThread) => listen(thread, [], AbortSignal.timeout(TURN_MS));

const workspaceName = async (person: Person, workspace: string) => {
  const summary = await rpcOk(person, "workspace/get", {}, summaryOf, workspace);
  return summary.workspace.name;
};

const owner = await signUp(origin, `agent-smoke-${run}@dataembed.local`, "Sky Smoke");
const {
  workspaces: [first],
} = await rpcOk(owner, "workspace/list", {}, membershipsOf);
assert.ok(first, "sign-up made the owner's workspace");
const workspace = first.slug;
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
      .filter((result) => !result.isError)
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
  const [pending] = ofKind(asked, "approvalPending");
  assert.ok(pending, "the rename waits for approval");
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
