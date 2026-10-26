/*
 * Whether a procedure only reads or may change something. A stale tab's refused call lost a
 * change only when it was a write (`createStaleTabGuard`): a refused read — a team change's
 * follow-up re-read, the runs poll — lost nothing, even while a mutation is still pending.
 * Every procedure of the contract is in exactly one set (`procedure-kind.test.ts` checks it), so a
 * new one has to be classified here.
 */

/** Procedures that only read: refused, they lose nothing the person did. */
export const READ_PROCEDURES: ReadonlySet<string> = new Set([
  "agent.listThreads",
  // Mints a token to stream an existing thread: nothing the person changed.
  "agent.token",
  "ai.getSettings",
  // Tries the settings in the form without saving them.
  "ai.testSettings",
  "apiKeys.list",
  "dataSources.get",
  "dataSources.introspect",
  "dataSources.list",
  // Tries a connection without saving it.
  "dataSources.test",
  "objects.get",
  "objects.list",
  "plugins.get",
  "plugins.list",
  "plugins.listActions",
  "records.events",
  "records.get",
  "records.list",
  "records.related",
  "records.search",
  "runs.get",
  "runs.list",
  "workspace.get",
  "workspace.invitation",
  "workspace.invitations",
  "workspace.list",
  "workspace.members",
]);

/** Procedures that may change something: refused, the person's change wasn't saved. */
export const WRITE_PROCEDURES: ReadonlySet<string> = new Set([
  "agent.deleteThread",
  "agent.renameThread",
  "agent.startThread",
  "ai.updateSettings",
  "apiKeys.create",
  "apiKeys.revoke",
  "attributes.create",
  "attributes.delete",
  "attributes.reorder",
  "attributes.update",
  "dataSources.create",
  "dataSources.delete",
  "dataSources.importTables",
  "dataSources.sync",
  "dataSources.update",
  "objects.create",
  "objects.delete",
  "objects.reorder",
  "objects.update",
  // A plugin's own method: it may change anything.
  "plugins.call",
  "plugins.runAction",
  "plugins.setEnabled",
  "plugins.updateSettings",
  "records.comment",
  "records.create",
  "records.delete",
  "records.update",
  "records.updateMany",
  "runs.cancel",
  "views.create",
  "views.delete",
  "views.update",
]);

/** True unless the procedure at `path` (`["records", "list"]`) is a known read. */
export const isWriteProcedure = (path: readonly string[]): boolean =>
  !READ_PROCEDURES.has(path.join("."));
