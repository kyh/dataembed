/*
 * What a procedure's declared access (`@repo/contract/access`) means for the web app, read from
 * the contract rather than restated here.
 */
import type { ContractPath } from "@repo/contract";
import { accessAt } from "@repo/contract";
import { roleReaches } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

/**
 * True unless the procedure at `path` (`["records", "list"]`) declares it only reads (`kind`).
 * A stale tab's refused call lost a change only when it was a write (`createStaleTabGuard`): a
 * refused read — a team change's follow-up re-read, the runs poll — lost nothing, even while a
 * mutation is still pending.
 */
export const isWriteProcedure = (path: readonly string[]): boolean =>
  accessAt(path)?.kind !== "read";

/**
 * Whether a person signed in with `role` in the workspace may call the procedure at `path`: one
 * that acts outside any workspace (`workspace: false`) any of them may; any other needs the role
 * it declares. The server enforces the same declaration, so a page offers a control only to
 * those whose call it would take. A signed-in person holds every scope.
 */
export const mayCall = (path: ContractPath, role: MemberRole): boolean => {
  const access = accessAt(path);
  if (access === undefined) {
    return false;
  }
  return (
    (access.callers === "people" && access.workspace === false) || roleReaches(role, access.role)
  );
};
