/**
 * The copilot's tools: every agent tool of the contract its person may use, the same set MCP
 * serves (`@repo/service/agent-tools/registry`), filtered by the person's role now (the copilot
 * holds every scope). They are resolved at the start of every turn (`tools/crm.ts`), so a
 * promotion or demotion reaches a thread that stays open for days.
 *
 * A call goes through the app router as the copilot acting for its person (`callAgentTool`): the
 * router re-checks their standing and role on every call, and records the change as the copilot's.
 * The person approves every write and every call that reaches outside the workspace before it
 * runs (`needsApproval`); reads inside the workspace run without asking.
 *
 * Each tool is rebuilt from its procedure path alone (eve replays a parked call from a durable
 * snapshot of `closure`), so nothing per-person is captured.
 */
import { callTitle, maskWriteOnly, toolNameOf } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { callAgentTool } from "@repo/service/agent-tools/call";
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { copilotPrincipal } from "@repo/service/agent-tools/copilot-auth";
import type { AgentTool, AgentToolInput } from "@repo/service/agent-tools/registry";
import { agentToolsFor, findAgentTool } from "@repo/service/agent-tools/registry";
import { APP_URL } from "@repo/service/auth/app-url";
import { copilotWorkspace } from "@repo/service/workspace/resolve-workspace";
import type { WorkspaceContext } from "@repo/service/workspace/workspace-context";
import { ORPCError } from "@orpc/server";
import type { ToolContext } from "eve/tools";
import { defineDurableCallback, defineDurableSchema, defineTool } from "eve/tools";
import { always, never } from "eve/tools/approval";

export { NO_LONGER_A_MEMBER_MESSAGE as NOT_A_MEMBER_MESSAGE } from "@repo/service/workspace/resolve-workspace";
export const ACCESS_CHECK_FAILED_MESSAGE = "The copilot couldn't check your access. Try again.";

/**
 * The workspace the caller's copilot acts in now, with the person's role. Throws, with a message
 * safe to show, for an unverified caller, a person who left, was removed or banned
 * (`NOT_A_MEMBER_MESSAGE`), and when that can't be checked (`ACCESS_CHECK_FAILED_MESSAGE`; the
 * cause is logged, never attached, since it holds the failed query).
 */
export const copilotStanding = async (
  caller: CopilotCaller | null,
): Promise<WorkspaceContext & { role: MemberRole }> => {
  const principal = copilotPrincipal(caller);
  try {
    return await copilotWorkspace(principal);
  } catch (error) {
    // The refusal of someone no longer in the workspace says so in safe words.
    if (error instanceof ORPCError) {
      throw error;
    }
    console.error("[copilot] membership check failed", error);
    // oxlint-disable-next-line eslint/preserve-caught-error -- the cause holds the failed query, and eve shows a cause chain to the model and the person
    throw new Error(ACCESS_CHECK_FAILED_MESSAGE);
  }
};

/** The tool a closure names (a tool removed by a deploy fails its parked call closed). */
const toolAt = (path: ProcedurePath): AgentTool => {
  const tool = findAgentTool(toolNameOf(path));
  if (!tool) {
    throw new Error(`The copilot has no tool for ${path.join(".")} any more.`);
  }
  return tool;
};

/**
 * One call of `tool` by the caller's copilot: as the copilot for the verified caller, never
 * anyone the input names. Whatever it throws reaches the model and the tool-step UI, so it
 * carries the tool error's message only.
 */
export const runCopilotCall = async (
  tool: AgentTool,
  input: Readonly<JsonObject>,
  caller: CopilotCaller | null,
) => {
  const outcome = await callAgentTool(copilotPrincipal(caller), tool, input, APP_URL);
  if (!outcome.ok) {
    throw new Error(outcome.message);
  }
  return outcome.value;
};

/** "Remove a member: ada@acme.com": the summary and what the call acts on, secrets masked. */
export const copilotLabel = (tool: AgentTool, input: JsonObject | undefined) =>
  callTitle(tool, maskWriteOnly(tool, input));

/** The person approves every write and every call that reaches outside; nothing else. */
export const copilotApproval = (tool: AgentTool) => (tool.needsApproval ? always() : never());

interface ToolClosure {
  path: ProcedurePath;
}

const executeCall = ({ path }: ToolClosure, input: AgentToolInput, ctx: ToolContext) =>
  runCopilotCall(toolAt(path), jsonObjectSchema.parse(input), ctx.session.auth.current);

const startLabel = ({ path }: ToolClosure, input: AgentToolInput) =>
  copilotLabel(toolAt(path), jsonObjectSchema.safeParse(input).data);

/** The eve tool for an agent tool. */
export const copilotTool = (tool: AgentTool) => {
  const closure: ToolClosure = { path: tool.path };
  return defineTool({
    approval: copilotApproval(tool),
    description: tool.modelDescription,
    execute: defineDurableCallback({ callback: executeCall, closure }),
    inputSchema: defineDurableSchema({ closure, schema: ({ path }) => toolAt(path).input }),
    label: { start: defineDurableCallback({ callback: startLabel, closure }) },
  });
};

/** The caller's tools for this turn, by name: what their role allows now. */
export const resolveCopilotTools = async (caller: CopilotCaller | null) => {
  const { role } = await copilotStanding(caller);
  return Object.fromEntries(
    agentToolsFor({ role, scopes: "all" }).map((tool) => [tool.name, copilotTool(tool)]),
  );
};
