import { roleRefusal } from "./access";
import type { ContractPath } from "./index";
import { accessAt } from "./index";
import type { MemberRole } from "./member/member-schema";

export const mayCall = (path: ContractPath, role: MemberRole) => {
  const access = accessAt(path);

  return access !== undefined && roleRefusal(access, role) === null;
};
