"use client";

import { roleReaches } from "@repo/contract/access";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";

/**
 * Whether the signed-in person is an owner or an admin, for the one rule a procedure's declared
 * access can't say because it depends on the input: only they give an object a record key
 * (`objects.update` with `primaryKey`, which the server checks with `assertAdmin`). Every other
 * control asks `useMayCall` (`@repo/plugin-sdk/app`) about the procedure it calls.
 */
export const useIsWorkspaceAdmin = (): boolean => roleReaches(useWorkspaceRole(), "admin");
