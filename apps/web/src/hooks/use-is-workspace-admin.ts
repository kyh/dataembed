"use client";

import { roleReaches } from "@repo/contract/access";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";

/**
 * Whether the signed-in person is an owner or an admin, for the rules a procedure's declared
 * access can't say because they depend on the input: only they hide an object (`objects.update`
 * with `isHidden`, which the server checks with `assertAdmin`). Every other control asks
 * `useMayCall` (`@repo/plugin-sdk/app`) about the procedure it calls.
 */
export const useIsWorkspaceAdmin = (): boolean => roleReaches(useWorkspaceRole(), "admin");
