import { BRIDGE_PAIR_PATH } from "@repo/contract/bridge/bridge-schema";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { landingWorkspace } from "@repo/service/workspace/resolve-workspace";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { bridgePairingPath } from "#/auth/bridge-pairing-path.ts";
import { requireUser } from "#/auth/require-user.ts";

/**
 * Where a computer's `pnpm bridge` sends a person to confirm its pairing: Settings → Data sources
 * of the workspace it names, else the one they used last, which asks them to check the code and
 * confirm; with no workspace yet, making one first. A route handler, so the answer is a 307 before
 * any HTML, as `/workspaces` is.
 */
export const GET = async (request: NextRequest) => {
  const asked = request.nextUrl.searchParams;
  const session = await requireUser({ next: `${BRIDGE_PAIR_PATH}?${asked.toString()}` });
  const named = asked.get("workspace") ?? "";
  const workspace = isWorkspaceSlug(named) ? named : await landingWorkspace(session);

  redirect(bridgePairingPath(asked, workspace));
};
