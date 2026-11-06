/**
 * What the MCP server tells a client as it connects (`initialize`, or `server/discover` on the
 * 2026-07-28 revision), generated for the credential: how to work with the tools, what agents
 * can't do and where a person does it, the scopes this credential lacks and how to get them, the
 * tools its person's role holds back, and the notes this workspace's people wrote for agents,
 * framed as context rather than policy.
 */
import { excludedOperations } from "@repo/contract/agent-catalog";
import type { ScopeInfo } from "@repo/contract/access";
import { roleReaches, SCOPES } from "@repo/contract/access";
import { RELATIVE_DATE_HELP } from "@repo/contract/crm/filter-schema";

import { AGENT_TOOLS } from "../agent-tools/registry";
import { workspaceNotes } from "../agent-tools/workspace-notes";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope, missingScopeHint } from "../workspace/workspace-context";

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
  "The sidebar and side panel (surface shell), the home page and each object's record page are layouts of sections: layouts_get reads one, layouts_update hides, shows, moves, configures or resets sections for everyone or only your person (audience), and layouts_history / layouts_restore undo a change.",
  "Records come with an absolute url: link them for the user.",
].join("\n");

const excludedSection = () =>
  [
    "Agents can't do these; a person does them in the app:",
    ...excludedOperations().map(({ access, summary }) => `- ${summary}: ${access.reason}`),
  ].join("\n");

const described = (scope: ScopeInfo) => `${scope.label} (${scope.id}): ${scope.description}`;

/** How a credential and the person it acts for are named. */
const credentialOf = ({ actor }: WorkspaceContext) =>
  actor.type === "oauth"
    ? { credential: "connection", person: "the person who connected it" }
    : { credential: "API key", person: "its creator" };

/** The scopes the credential lacks, and how to get each (`missingScopeHint`). */
const lackedSection = (workspace: WorkspaceContext) => {
  const { scopes } = workspace;
  if (scopes === "all") {
    return null;
  }
  const lacked = SCOPES.filter((scope) => !scopes.includes(scope.id));
  if (lacked.length === 0) {
    return null;
  }
  return [
    `This ${credentialOf(workspace).credential} lacks these scopes, so their tools aren't listed:`,
    ...lacked.map((scope) => `- ${described(scope)} ${missingScopeHint(workspace, scope)}`),
  ].join("\n");
};

const ROLE_NAME = { admin: "an admin", member: "a member", owner: "an owner" } as const;

/**
 * The tools the credential's scopes cover but its person's role doesn't reach: the role, not the
 * credential, holds them back, so a new credential wouldn't list them either.
 */
const roleLimitedSection = (workspace: WorkspaceContext) => {
  const { role } = workspace;
  if (role === null) {
    return null;
  }
  const held = AGENT_TOOLS.filter(
    ({ access }) =>
      !roleReaches(role, access.role) &&
      (access.scope === null || hasScope(workspace, access.scope)),
  );
  if (held.length === 0) {
    return null;
  }
  const { credential, person } = credentialOf(workspace);
  return [
    `This ${credential}'s scopes cover these tools, but they need a higher role than ${person} has (${ROLE_NAME[role]} of this workspace), so they aren't listed. A new ${credential} won't add them; only a change of that person's role would:`,
    ...held.map(
      ({ access, name }) =>
        `- ${name}: ${access.role === "owner" ? "owners" : "owners and admins"}`,
    ),
  ].join("\n");
};

/**
 * Everything a client is told as it connects for a credential (an API key or a connected app)
 * acting as `workspace`.
 */
export const mcpInstructions = async (workspace: WorkspaceContext) => {
  const notes = await workspaceNotes(workspace);
  return [
    MCP_INSTRUCTIONS,
    excludedSection(),
    lackedSection(workspace),
    roleLimitedSection(workspace),
    notes,
  ]
    .filter((section) => section !== null)
    .join("\n\n");
};
