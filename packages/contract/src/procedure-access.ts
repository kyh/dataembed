/*
 * What a procedure's declared access (`./access`) means for a person's controls (the app's pages
 * and plugin UI), read from the contract rather than restated where it is used.
 */
import type { ContractPath } from "./index";
import { accessAt } from "./index";
import { roleCeiling, scopeReaches } from "./access";
import type { MemberRole } from "./workspace/workspace-schema";

/**
 * Whether a person signed in with `role` in the workspace may call the procedure at `path`: their
 * role's ceiling reaches the scope it declares, and an owner-only one is for owners (people-only
 * and public procedures, those outside any workspace among them, are for any member). The server
 * enforces the same declaration, so a page offers a control only to those whose call it would
 * take.
 */
export const mayCall = (path: ContractPath, role: MemberRole): boolean => {
  const access = accessAt(path);
  if (access === undefined) {
    return false;
  }
  if (access.callers !== "agents") {
    return true;
  }
  if (access.ownerOnly === true && role !== "owner") {
    return false;
  }
  return scopeReaches(roleCeiling(role), access.scope);
};
