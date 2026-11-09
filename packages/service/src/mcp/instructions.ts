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
import { MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";

import { AGENT_TOOLS } from "../agent-tools/registry";
import { workspaceNotes } from "../agent-tools/workspace-notes";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope, missingScopeHint } from "../workspace/workspace-context";

/** How to work with this server, for every credential. */
export const MCP_INSTRUCTIONS = [
  "dataembed is a CRM over Postgres: each table of a connected database is an object, its rows records. A workspace without one can take the sample database (data_sources_create_sample): companies, people and deals in a schema of its own, safe to change.",
  "Start with workspace_describe: the objects with their attributes (slug, type, select options, the object a reference points at), views, data sources, the plugin actions you can run and each attribute's filter operators. Name objects and attributes by its slugs.",
  "Records: records_search turns a label into a record id; records_list pages through an object with a precise filter, not through everything; records_get reads one whole. Lists, activity and write results shorten long values and name each in truncated: never write a shortened value back.",
  "Numbers: records_aggregate counts, sums and averages records, overall or per group (deals by stage, by month), with records_list's filters. sql_query runs one read-only statement (SELECT, WITH…) against a data source, for joins and what a filter can't say: each object is a table of it, its attributes columns.",
  `Dates are calendar days. ${RELATIVE_DATE_HELP}`,
  `Imports: records_import takes up to ${MAX_IMPORT_ROWS} rows a call. Run it with dryRun: true first: it writes nothing and answers what it would insert, update and fail.`,
  "Schema: schema_preview shows the SQL schema_change would run to add columns or a table, or why it would be refused (the data source's access must allow schema changes): show it to the person first.",
  "Scopes are read, write and admin, each including the one before; every tool's description ends with the scope it needs.",
  "Activity and undo: writes are logged under this credential's name, or an agent session's kind (Copilot, AI fill, Web search), and return the activityIds that activity_undo takes to put a change back: record edits, view, layout and plugin changes, a view's delete. Record and view creates, record and plugin deletes, the records an import added and schema changes are final. activity_list says what each entry changed and whether you may undo it; a change marked setAgain set a value the field already held. A write that fails saying it may have been saved: read the records before writing again.",
  "Approvals: a change that can't be undone (deleting records, fields, plugins, data sources or the workspace, a schema change, a connection, credentials, the team, the workspace's name) doesn't run when called: it fails saying it hasn't run and waits for an owner or admin to approve it in the app, naming the approval id. Tell the person, don't call it again; approvals_get says whether it ran, and what it answered.",
  "Just me or everyone: views_update and layouts_update change a view or a page's sections (the sidebar and side panel, the home page, a record page) for the person you act for only, the default. views_save_for_everyone and layouts_save_for_everyone change them for everyone: only when asked to.",
  "Plugins: plugins_create builds a workspace plugin, sections for pages, from a manifest following plugins_manifest_schema (read it first; prefer a spec of the catalog's nodes to a frame). It is the person's own until plugins_save_for_everyone; a manifest that can't work is refused with each problem and where it is. plugins_run_action runs a bundled plugin's action; one that starts a job answers with it: our agent works on it unattended, within its own budget. jobs_get with waitSeconds follows it, jobs_list shows what runs, jobs_cancel stops one.",
  "Records come with an absolute url: link them for the user.",
].join("\n");

/** What agents can't do, one line per reason: the copilot's seven procedures share theirs. */
const excludedSection = () => {
  const byReason = Map.groupBy(excludedOperations(), ({ access }) => access.reason);
  return [
    "Agents can't do these; a person does them in the app:",
    ...[...byReason].map(
      ([reason, operations]) =>
        `- ${operations.map(({ summary }) => summary).join("; ")}: ${reason}`,
    ),
  ].join("\n");
};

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
