import type { ContractPath } from "./index";
import { accessAt } from "./index";
import { roleRefusal } from "./access";
import type { MemberRole } from "./workspace/workspace-schema";

export const mayCall = (path: ContractPath, role: MemberRole): boolean => {
  const access = accessAt(path);
  return access !== undefined && roleRefusal(access, role) === null;
};
