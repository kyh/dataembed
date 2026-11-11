// One agent tool call, for MCP and the copilot alike: through the app router as the caller, so
// auth, scopes and DTO projections are the router's own. It ends ran, held (an irreversible call
// waits for approval) or failed.
import type { CredentialPrincipal, ORPCContext } from "../orpc-context";
import { slugOf } from "../workspace/resolve-workspace";
import { credentialWorkspace } from "../workspace/workspace-context";
import { MAX_READ_RESULT_CHARS } from "./compact";
import type { PresentView } from "./presenters/presenter";
import type { AgentCallOutcome } from "./call-outcome";
import { invalidInputMessage, outcomeOfError } from "./call-outcome";
import type { AgentTool, AgentToolInput } from "./registry";

const viewOf = async (principal: CredentialPrincipal, origin: string): Promise<PresentView> => {
  const { organizationId } = credentialWorkspace(principal);
  return { organizationId, origin, workspace: await slugOf(organizationId) };
};

const NARROWING_INPUTS = new Map([
  ["attributeIds", "fewer attributes (attributeIds)"],
  ["filter", "a filter"],
  ["limit", "a smaller limit"],
  ["object", "one object (object)"],
  ["search", "a search"],
  ["tables", "fewer tables (tables)"],
]);

const tooLarge = (tool: AgentTool, length: number) => {
  const required = new Set(tool.inputJsonSchema.required);
  const ways = Object.keys(tool.input.shape).flatMap((field) => {
    const way = NARROWING_INPUTS.get(field);
    return way && !required.has(field) ? [way] : [];
  });
  const ask =
    ways.length > 0
      ? `Ask for less: ${ways.join(", or ")}.`
      : "This tool has no input that returns less.";
  return `The result of ${tool.name} is too large to return (${length.toLocaleString("en-US")} characters). ${ask} Nothing was cut or skipped.`;
};

export const callAgentTool = async (
  principal: CredentialPrincipal,
  tool: AgentTool,
  args: AgentToolInput,
  origin: string,
): Promise<AgentCallOutcome> => {
  const context: ORPCContext = { headers: new Headers(), principal };
  try {
    const presented = await tool.present(args, { context, view: await viewOf(principal, origin) });
    if (!presented.ok) {
      return { kind: "failed", text: invalidInputMessage(tool.name, presented.issues) };
    }
    const { text } = presented;
    if (tool.access.kind === "read" && text.length > MAX_READ_RESULT_CHARS) {
      return { kind: "failed", text: tooLarge(tool, text.length) };
    }
    return { kind: "ran", text };
  } catch (error) {
    return outcomeOfError(tool.name, error);
  }
};
