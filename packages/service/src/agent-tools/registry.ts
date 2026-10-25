/**
 * Every agent tool, in the order agents see them. The copilot wraps each typed definition as an
 * eve tool (`apps/web/agent/tools/<name>.ts`); the MCP server serves this list, filtered to what
 * the API key may do.
 */
import { hasScope } from "../workspace/workspace-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AgentTool } from "./agent-tool";
import { toAgentTool } from "./agent-tool";
import { createRecord } from "./create-record";
import { deleteRecords } from "./delete-records";
import { describeWorkspace } from "./describe-workspace";
import { getRecord } from "./get-record";
import { getRun } from "./get-run";
import { listActions } from "./list-actions";
import { queryRecords } from "./query-records";
import { runAction } from "./run-action";
import { updateRecord } from "./update-record";

export const AGENT_TOOLS: readonly AgentTool[] = [
  toAgentTool(describeWorkspace),
  toAgentTool(queryRecords),
  toAgentTool(getRecord),
  toAgentTool(createRecord),
  toAgentTool(updateRecord),
  toAgentTool(deleteRecords),
  toAgentTool(listActions),
  toAgentTool(runAction),
  toAgentTool(getRun),
];

/** The tools a caller may use: those needing no scope, or a scope the caller holds. */
export const agentToolsFor = (workspace: WorkspaceContext) =>
  AGENT_TOOLS.filter((tool) => tool.scope === null || hasScope(workspace, tool.scope));

export const findAgentTool = (name: string) => AGENT_TOOLS.find((tool) => tool.name === name);
