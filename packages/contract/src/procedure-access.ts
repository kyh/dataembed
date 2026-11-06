/*
 * What a procedure's declared access (`./access`) means for a person's controls (the app's pages
 * and plugin UI), read from the contract rather than restated where it is used.
 */
import type { ContractPath } from "./index";
import { accessAt } from "./index";
import { roleReaches } from "./access";
import type { MemberRole } from "./workspace/workspace-schema";

/**
 * Whether a person signed in with `role` in the workspace may call the procedure at `path`: their
 * role reaches the one it declares (people-only procedures, those outside any workspace among
 * them, declare `member`). The server enforces the same declaration, so a page offers a control
 * only to those whose call it would take. A signed-in person holds every scope.
 */
export const mayCall = (path: ContractPath, role: MemberRole): boolean => {
  const access = accessAt(path);
  return access !== undefined && roleReaches(role, access.role);
};
