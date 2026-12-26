import { sessionMayCall } from "./access.ts";
import type { ContractPath } from "./index.ts";
import { accessAt } from "./index.ts";
import type { OpenedAs } from "./member/member-schema.ts";

export const mayCall = (path: ContractPath, openedAs: OpenedAs) => {
  const access = accessAt(path);

  return access !== undefined && sessionMayCall(access, openedAs);
};
