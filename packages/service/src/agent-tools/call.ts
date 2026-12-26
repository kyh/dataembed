import { PUBLIC_DEMO_SLUG } from "@repo/contract/workspace/workspace-paths";

import type { CredentialPrincipal, ORPCContext, VisitorSessionPrincipal } from "../orpc-context.ts";
import { ownSlugOf } from "../workspace/resolve-workspace.ts";
import { credentialWorkspace } from "../workspace/workspace-context.ts";
import type { AgentCallOutcome } from "./call-outcome.ts";
import { invalidInputMessage, outcomeOfError } from "./call-outcome.ts";
import { MAX_READ_RESULT_CHARS } from "./compact.ts";
import type { AgentTool, AgentToolInput } from "./registry.ts";

type ToolCaller = CredentialPrincipal | VisitorSessionPrincipal;

const linksFor = async (principal: ToolCaller, origin: string) =>
  principal.kind === "visitor_session"
    ? { origin, workspace: PUBLIC_DEMO_SLUG, workspaceId: principal.workspaceId }
    : {
        origin,
        workspace: await ownSlugOf(principal),
        workspaceId: credentialWorkspace(principal).workspaceId,
      };

const NARROWING_INPUTS = new Map([
  ["fields", "fewer fields (fields)"],
  ["filter", "a filter"],
  ["limit", "a smaller limit"],
  ["object", "one object (object)"],
  ["search", "a search"],
]);

const tooLarge = (tool: AgentTool, length: number) => {
  const required = new Set(tool.inputJsonSchema.required);

  const ways = Object.keys(tool.input.shape).flatMap((field) => {
    const way = NARROWING_INPUTS.get(field);

    return way !== undefined && way !== "" && !required.has(field) ? [way] : [];
  });

  const ask =
    ways.length > 0
      ? `Ask for less: ${ways.join(", or ")}.`
      : "This tool has no input that returns less.";

  return `The result of ${tool.name} is too large to return (${length.toLocaleString("en-US")} characters). ${ask} Nothing was cut or skipped.`;
};

export const callAgentTool = async (
  principal: ToolCaller,
  tool: AgentTool,
  args: AgentToolInput,
  origin: string,
) => {
  const context: ORPCContext = { headers: new Headers(), principal };

  try {
    const presented = await tool.present(args, {
      context,
      links: await linksFor(principal, origin),
    });

    if (!presented.ok) {
      return {
        guidance: `Call ${tool.name} again with each input named fixed, and only the inputs it takes.`,
        kind: "failed",
        text: invalidInputMessage(tool.name, presented.issues, Object.keys(tool.input.shape)),
      } satisfies AgentCallOutcome;
    }

    const { text } = presented;

    if (tool.access.kind === "read" && text.length > MAX_READ_RESULT_CHARS) {
      return { kind: "failed", text: tooLarge(tool, text.length) } satisfies AgentCallOutcome;
    }

    return { kind: "ran", text } satisfies AgentCallOutcome;
  } catch (error) {
    return outcomeOfError(tool.name, error);
  }
};
