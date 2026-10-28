/**
 * What the MCP server tells a client on `initialize`, generated for the credential: how to work
 * with the tools, what agents can't do and where a person does it, the scopes this credential
 * lacks and how to get them, and the notes this workspace's people wrote for agents, framed as
 * context rather than policy.
 */
import { excludedOperations } from "@repo/contract/agent-catalog";
import type { ScopeInfo } from "@repo/contract/access";
import { SCOPES } from "@repo/contract/access";
import { RELATIVE_DATE_HELP } from "@repo/contract/crm/filter-schema";

import { workspaceNotes } from "../agent-tools/workspace-notes";
import { missingScopeHint } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";

/** How to work with this server, for every credential. */
export const MCP_INSTRUCTIONS = [
  "dataembed is a CRM whose objects (People, Companies, Deals, and any table of a connected Postgres) hold records.",
  "Start with workspace_describe: every object with its attributes (slug, type, select options, the object a reference points at), saved views, data sources, the plugin actions you can run, and the filter operators each attribute takes.",
  "Name objects and attributes by the slugs it lists (ids and attribute labels work too). Find a record by its label with records_search; list with a precise records_list filter rather than paging through everything.",
  "Lists, activity and write results shorten long values and name each in truncated with its full length. Never write a shortened value back: read the record whole with records_get first, or the rest is lost.",
  "In records_events, an edit's change marked setAgain set a value the field already held.",
  `Dates are calendar days. ${RELATIVE_DATE_HELP}`,
  "Writes are recorded under this credential's name in each record's activity. Deletes can't be undone: confirm with the user first. A write that comes back with a warning was saved: don't repeat it. A write that fails with OUTCOME_UNKNOWN may have been saved: read the records it names before writing again.",
  "Long plugin actions return a run: wait for it with runs_get (waitSeconds up to 20) instead of starting the action again.",
  "Records come with an absolute url: link them for the user.",
].join("\n");

const excludedSection = () =>
  [
    "Agents can't do these; a person does them in the app:",
    ...excludedOperations().map(({ access, summary }) => `- ${summary}: ${access.reason}`),
  ].join("\n");

const described = (scope: ScopeInfo) => `${scope.label} (${scope.id}): ${scope.description}`;

/** The scopes the credential lacks, and how to get each (`missingScopeHint`). */
const lackedSection = (workspace: WorkspaceContext) => {
  const { actor, scopes } = workspace;
  if (scopes === "all") {
    return null;
  }
  const lacked = SCOPES.filter((scope) => !scopes.includes(scope.id));
  if (lacked.length === 0) {
    return null;
  }
  const credential = actor.type === "oauth" ? "connection" : "API key";
  return [
    `This ${credential} lacks these scopes, so their tools aren't listed:`,
    ...lacked.map((scope) => `- ${described(scope)} ${missingScopeHint(workspace, scope)}`),
  ].join("\n");
};

/**
 * Everything a client is told on `initialize` for a credential (an API key or a connected app)
 * acting as `workspace`.
 */
export const mcpInstructions = async (workspace: WorkspaceContext) => {
  const notes = await workspaceNotes(workspace);
  return [MCP_INSTRUCTIONS, excludedSection(), lackedSection(workspace), notes]
    .filter((section) => section !== null)
    .join("\n\n");
};
