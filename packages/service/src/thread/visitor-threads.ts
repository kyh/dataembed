import { randomUUID } from "node:crypto";

import type { SendThreadMessageInput, StartThreadInput } from "@repo/contract/thread/thread-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { parseCookies } from "better-auth/cookies";
import { signJWT, verifyJWT } from "better-auth/crypto";
import { z } from "zod";

import { VISITOR_THREAD_BUDGET_CENTS } from "../agent/budgets.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { APP_URL } from "../auth/app-url.ts";
import { rateLimitAddressOf } from "../auth/auth.ts";
import { deriveSecret } from "../crypto/derive-secret.ts";
import { PUBLIC_DEMO_OUT_OF_BUDGET, publicDemoSpent } from "../demo/public-demo-spend.ts";
import { badRequest, notFound, preconditionFailed } from "../errors.ts";
import type { ORPCContext } from "../orpc-context.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import type { OpenedWorkspace, VisitorWorkspace } from "../workspace/workspace-context.ts";
import type { ThreadOwner } from "./threads.ts";
import { sendThreadMessage, startThread } from "./threads.ts";

const VISITOR_COOKIE = "de_visitor";
const VISITOR_SECONDS = 30 * 86_400;

const MAX_MESSAGE_CHARS = 2000;
const MAX_CONTEXT_CHARS = 8000;

const claimsSchema = z.object({ sub: z.uuid() });

const signingSecret = () => deriveSecret("visitor").toString("base64url");

const visitorCookie = async (visitorId: string) =>
  [
    `${VISITOR_COOKIE}=${await signJWT({ sub: visitorId }, signingSecret(), VISITOR_SECONDS)}`,
    "Path=/api/orpc",
    `Max-Age=${VISITOR_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
    new URL(APP_URL).protocol === "https:" ? "Secure" : null,
  ]
    .filter((part) => part !== null)
    .join("; ");

const visitorIdOf = async (headers: Headers) => {
  const token = parseCookies(headers.get("cookie") ?? "").get(VISITOR_COOKIE);

  if (token === undefined) {
    return null;
  }

  const claims = claimsSchema.safeParse(await verifyJWT(token, signingSecret()));

  return claims.data?.sub ?? null;
};

/** Whose threads a call means: a member's own, or those of a visitor's browser; null when it has started none. */
export const threadOwnerOf = async (workspace: OpenedWorkspace, headers: Headers) => {
  if (workspace.role !== "visitor") {
    return workspace;
  }

  const userId = await visitorIdOf(headers);

  return userId === null
    ? null
    : ({ userId, workspaceId: workspace.workspaceId } satisfies ThreadOwner);
};

export const requireThreadOwner = async (workspace: OpenedWorkspace, headers: Headers) => {
  const owner = await threadOwnerOf(workspace, headers);

  if (owner === null) {
    throw notFound("No such thread.");
  }

  return owner;
};

/** Why the demo's copilot takes no message now, or null while it does. */
export const visitorCopilotOff = async ({ workspaceId }: VisitorWorkspace) =>
  (await publicDemoSpent(workspaceId)) ? PUBLIC_DEMO_OUT_OF_BUDGET : null;

interface VisitorCall extends Pick<ORPCContext, "headers" | "resHeaders"> {
  workspace: VisitorWorkspace;
}

const smallContext = (context: JsonObject | undefined) =>
  JSON.stringify(context ?? {}).length > MAX_CONTEXT_CHARS ? undefined : context;

const admitted = async <T extends { context?: JsonObject | undefined; message: string }>(
  { headers, workspace }: VisitorCall,
  input: T,
) => {
  if (input.message.length > MAX_MESSAGE_CHARS) {
    throw badRequest(
      `In the demo, keep a message to ${MAX_MESSAGE_CHARS.toLocaleString("en-US")} characters.`,
    );
  }

  const off = await visitorCopilotOff(workspace);

  if (off !== null) {
    throw preconditionFailed(off);
  }

  await takeRateLimit(RATE_LIMITS.visitorAsk, { address: rateLimitAddressOf(headers) });

  return { ...input, context: smallContext(input.context) };
};

export const startVisitorThread = async (
  runtime: AgentRuntime | null,
  call: VisitorCall,
  input: StartThreadInput,
) => {
  const taken = await admitted(call, input);
  const userId = (await visitorIdOf(call.headers)) ?? randomUUID();
  const owner = { userId, workspaceId: call.workspace.workspaceId };
  const started = await startThread(runtime, owner, taken, VISITOR_THREAD_BUDGET_CENTS);
  call.resHeaders?.append("Set-Cookie", await visitorCookie(userId));

  return started;
};

export const sendVisitorMessage = async (
  runtime: AgentRuntime | null,
  call: VisitorCall,
  input: SendThreadMessageInput,
) => {
  const owner = await requireThreadOwner(call.workspace, call.headers);

  return await sendThreadMessage(runtime, owner, await admitted(call, input));
};
