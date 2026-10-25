/**
 * Wraps a shared agent tool (`@repo/service/agent-tools`) as one of the copilot's eve tools: same
 * description and input schema, run in the verified caller's workspace, and — for calls that can
 * change data — held for the person's approval first (`copilotApproval`).
 *
 * eve validates input with the tool's own zod schema; it's parsed once more here because eve
 * types the result through Standard Schema, which TypeScript can't relate to zod's output type
 * for a generic schema. Parsing validated input again is idempotent.
 */
import type { AgentToolDefinition } from "@repo/service/agent-tools/agent-tool";
import { copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { agentToolErrorMessage } from "@repo/service/agent-tools/tool-errors";
import type { WorkspaceContext } from "@repo/service/workspace/workspace-context";
import { defineTool } from "eve/tools";
import type { ApprovalContext } from "eve/tools/approval";
import { always, never } from "eve/tools/approval";
import type { z } from "zod";

import { assertStillMember, memberWorkspace } from "./copilot-member";

/** What eve hands a tool's `execute`: its input schema's output, as Standard Schema spells it. */
type ToolInput<TInput extends z.ZodObject> = NonNullable<TInput["~standard"]["types"]>["output"];

/** eve's approval outcomes: hold the call for the person, or run it without asking. */
type CopilotApprovalStatus = "not-applicable" | "user-approval";

/** The caller's workspace, or null for a caller the copilot channel didn't verify. */
const verifiedWorkspace = (caller: CopilotCaller | null): WorkspaceContext | null => {
  try {
    return copilotWorkspace(caller);
  } catch {
    return null;
  }
};

/**
 * Whether one call of a tool whose approval depends on its input (`requiresApproval`, e.g.
 * run_action: read-only plugin actions run without asking) waits for the person. Input that
 * doesn't parse, an unverified caller or a failed check all require approval: the gate fails
 * closed, and `execute` still refuses whatever it must. A person no longer in the workspace (or
 * a membership check that fails) gets a safe error instead, which ends the turn.
 */
export const callApprovalStatus = async <TInput extends z.ZodObject>(
  tool: AgentToolDefinition<TInput>,
  caller: CopilotCaller | null,
  toolInput?: ApprovalContext["toolInput"],
): Promise<CopilotApprovalStatus> => {
  if (!tool.requiresApproval) {
    return tool.effects.writes ? "user-approval" : "not-applicable";
  }
  const parsed = await tool.inputSchema.safeParseAsync(toolInput);
  const workspace = verifiedWorkspace(caller);
  if (!parsed.success || !workspace) {
    return "user-approval";
  }
  await assertStillMember(workspace);
  try {
    const required = await tool.requiresApproval(workspace, parsed.data);
    return required ? "user-approval" : "not-applicable";
  } catch {
    return "user-approval";
  }
};

/**
 * The eve approval policy for a tool: per call from `requiresApproval` when the tool has one;
 * otherwise every call of a tool that writes, and none of a tool that only reads.
 */
export const copilotApproval = <TInput extends z.ZodObject>(tool: AgentToolDefinition<TInput>) => {
  if (!tool.requiresApproval) {
    return tool.effects.writes ? always() : never();
  }
  return (ctx: ApprovalContext) =>
    callApprovalStatus(tool, ctx.session.auth.current, ctx.toolInput);
};

/**
 * One call of a copilot tool. The workspace comes from the verified caller only, never from tool
 * input, and only while that person is still a member (they may have been removed mid-turn).
 * Whatever it throws reaches the model and the tool-step UI: the membership check's own safe
 * messages, or the tool's error mapped by `agentToolErrorMessage`.
 */
export const executeCopilotCall = async <TInput extends z.ZodObject>(
  tool: AgentToolDefinition<TInput>,
  caller: CopilotCaller | null,
  input: ToolInput<TInput>,
) => {
  const workspace = await memberWorkspace(caller);
  try {
    return await tool.execute(workspace, await tool.inputSchema.parseAsync(input));
  } catch (error) {
    throw new Error(agentToolErrorMessage(tool.name, error), { cause: error });
  }
};

export const copilotTool = <TInput extends z.ZodObject>(tool: AgentToolDefinition<TInput>) =>
  defineTool({
    approval: copilotApproval(tool),
    description: tool.description,
    execute: (input, ctx) => executeCopilotCall(tool, ctx.session.auth.current, input),
    inputSchema: tool.inputSchema,
    label: {
      start: (input) => {
        const parsed = tool.inputSchema.safeParse(input);
        return parsed.success ? tool.label(parsed.data) : tool.title;
      },
    },
  });
