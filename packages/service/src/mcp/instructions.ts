/**
 * What the MCP server tells a client as it connects (`initialize`, or `server/discover` on the
 * 2026-07-28 revision), generated for the credential: how to work with the tools, what agents
 * can't do and where a person does it, the scopes above this credential's and how to get them, the
 * tools only an owner holds, and the notes this workspace's people wrote for agents, framed as
 * context rather than policy.
 */
import { excludedOperations } from "@repo/contract/agent-catalog";
import type { ScopeInfo } from "@repo/contract/access";
import { SCOPE_INFOS, scopeInfo } from "@repo/contract/access";
import { RELATIVE_DATE_HELP } from "@repo/contract/crm/filter-schema";

import { AGENT_TOOLS } from "../agent-tools/registry";
import { workspaceNotes } from "../agent-tools/workspace-notes";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope, missingScopeHint } from "../workspace/workspace-context";

/** How to work with this server, for every credential. */
export const MCP_INSTRUCTIONS = [
  "dataembed is a CRM over Postgres: every table of a connected database is an object whose rows are records. A workspace with none can take the sample database (data_sources_create_sample): companies, people and deals in a schema of its own, safe to change.",
  "Start with workspace_describe: every object with its attributes (slug, type, select options, the object a reference points at), saved views, data sources, the plugin actions you can run, and the filter operators each attribute takes.",
  "Name objects and attributes by the slugs it lists (ids and attribute labels work too). Find a record by its label with records_search; list with a precise records_list filter rather than paging through everything.",
  "Lists, activity and write results shorten long values and name each in truncated with its full length. Never write a shortened value back: read the record whole with records_get first, or the rest is lost.",
  "In activity_list, an edit's change marked setAgain set a value the field already held.",
  "For counts, sums and averages of an object's records, overall or per group (deals by stage, by month), records_aggregate takes records_list's filters. For joins and anything a filter can't say, sql_query runs one read-only statement (SELECT, WITH…) against a data source: each object is a table of its data source, its columns the attributes' columns.",
  `Dates are calendar days. ${RELATIVE_DATE_HELP}`,
  "Scopes are read, write and admin, each including the one before; every tool's description ends with the scope it needs.",
  "Writes are recorded in the activity log under this credential's name, or an agent session's kind (Copilot, AI fill, Web search), and return the activityIds that activity_undo takes to put a change back; record creates and deletes, view creates and schema changes can't be undone, a view's delete can. A change that can't be undone at all (deleting records, fields, data sources or the workspace, a schema change, a credential, the team) doesn't run when called: it waits for an owner or admin to approve it in the app, and approvals_get says whether it ran, and what it answered. A write that fails saying the change may have been saved: read the records before writing again.",
  "The sidebar and side panel (surface shell), the home page and each object's record page are layouts of sections: layouts_get reads one, and layouts_update hides, shows, moves, configures or resets sections for the person you act for only, as views_update changes a view for them only. layouts_save_for_everyone and views_save_for_everyone change them for everyone: only when asked to.",
  "Some plugin actions start a job (plugins_run_action answers with it): our agent does the work unattended after the call, within a budget of its own. jobs_get with waitSeconds follows one to its end; jobs_list shows what runs; jobs_cancel stops one.",
  "Records come with an absolute url: link them for the user.",
].join("\n");

const excludedSection = () =>
  [
    "Agents can't do these; a person does them in the app:",
    ...excludedOperations().map(({ access, summary }) => `- ${summary}: ${access.reason}`),
  ].join("\n");

const described = (scope: ScopeInfo) => `${scope.label} (${scope.id}): ${scope.description}`;

/** How a credential and the person it acts for are named. */
const credentialOf = ({ actor }: WorkspaceContext) => {
  switch (actor.type) {
    case "agent": {
      return { credential: "agent session", person: "the person it acts for" };
    }
    case "oauth": {
      return { credential: "connection", person: "the person who connected it" };
    }
    default: {
      return { credential: "API key", person: "its creator" };
    }
  }
};

/** The scopes above the credential's, and how to get each (`missingScopeHint`). */
const lackedSection = (workspace: WorkspaceContext) => {
  const above = SCOPE_INFOS.filter((scope) => !hasScope(workspace, scope.id));
  if (above.length === 0) {
    return null;
  }
  const held = scopeInfo(workspace.scope);
  return [
    `This ${credentialOf(workspace).credential} acts with the ${held.label} scope (${held.id}), so the tools that need more aren't listed:`,
    ...above.map((scope) => `- ${described(scope)} ${missingScopeHint(workspace, scope.id)}`),
  ].join("\n");
};

const ROLE_NAME = { admin: "an admin", member: "a member", owner: "an owner" } as const;

/**
 * The tools for owners only, which the credential's scope covers but its person's role doesn't:
 * the role, not the credential, holds them back, so a new credential wouldn't list them either.
 */
const ownerOnlySection = (workspace: WorkspaceContext) => {
  const { role } = workspace;
  if (role === null || role === "owner") {
    return null;
  }
  const held = AGENT_TOOLS.filter(
    ({ access }) => access.ownerOnly === true && hasScope(workspace, access.scope),
  );
  if (held.length === 0) {
    return null;
  }
  const { credential, person } = credentialOf(workspace);
  return [
    `This ${credential}'s scope covers these tools, but they are for owners only and ${person} is ${ROLE_NAME[role]} of this workspace, so they aren't listed. A new ${credential} won't add them; only a change of that person's role would:`,
    ...held.map(({ name }) => `- ${name}`),
  ].join("\n");
};

/**
 * Everything a client is told as it connects for a credential (an API key, a connected app or an
 * agent session) acting as `workspace`.
 */
export const mcpInstructions = async (workspace: WorkspaceContext) => {
  const notes = await workspaceNotes(workspace);
  return [
    MCP_INSTRUCTIONS,
    excludedSection(),
    lackedSection(workspace),
    ownerOnlySection(workspace),
    notes,
  ]
    .filter((section) => section !== null)
    .join("\n\n");
};
