import { sessionMayCall } from "./access.ts";
import type { ContractPath } from "./index.ts";
import { accessAt } from "./index.ts";
import type { MemberRole } from "./member/member-schema.ts";

export const mayCall = (path: ContractPath, role: MemberRole) => {
  const access = accessAt(path);

  return access !== undefined && sessionMayCall(access, role);
};
