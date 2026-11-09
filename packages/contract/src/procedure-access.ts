import type { ContractPath } from "./index";
import { accessAt } from "./index";
import { roleCeiling, scopeReaches } from "./access";
import type { MemberRole } from "./workspace/workspace-schema";

/**
 * The server enforces the same declaration, so a page offers a control only to those whose call
 * it would take.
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
