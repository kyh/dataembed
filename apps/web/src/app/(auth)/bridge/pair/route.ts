import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { BRIDGE_PAIR_PATH } from "@repo/contract/bridge/bridge-schema";
import {
  isWorkspaceSlug,
  NEW_WORKSPACE_PATH,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { landingWorkspace } from "@repo/service/workspace/resolve-workspace";

import { requireUser } from "@/auth/require-user";

const KEPT = ["key", "computer"] as const;

/**
 * Where a computer's `pnpm bridge` sends a person to confirm its pairing: Settings → Data sources
 * of the workspace it names, else the one they used last, which asks them to check the code and
 * confirm. A route handler, so the answer is a 307 before any HTML, as `/workspaces` is.
 */
export const GET = async (request: NextRequest) => {
  const asked = request.nextUrl.searchParams;
  const kept = new URLSearchParams();

  for (const name of KEPT) {
    const value = asked.get(name);

    if (value !== null) {
      kept.set(name === "key" ? "pair" : name, value.slice(0, 100));
    }
  }

  const session = await requireUser({ next: `${BRIDGE_PAIR_PATH}?${asked.toString()}` });
  const named = asked.get("workspace") ?? "";
  const workspace = isWorkspaceSlug(named) ? named : await landingWorkspace(session);

  redirect(
    workspace === null
      ? NEW_WORKSPACE_PATH
      : `${workspacePath(workspace, "/settings/data-sources")}?${kept.toString()}`,
  );
};
