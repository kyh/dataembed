import { BRIDGE_PAIR_PATH } from "@repo/contract/bridge/bridge-schema";
import { NEW_WORKSPACE_PATH, workspacePath } from "@repo/contract/workspace/workspace-paths";

const KEPT = [
  ["key", "pair"],
  ["computer", "computer"],
] as const;

/**
 * Where the pairing link `pnpm bridge` opened leads a signed-in person: the confirm in Settings →
 * Data sources of `workspace`, the computer's key and name with it. With no workspace yet, making
 * one comes first, and returns to the link, so the pairing waits through it.
 */
export const bridgePairingPath = (asked: URLSearchParams, workspace: string | null) => {
  if (workspace === null) {
    const back = `${BRIDGE_PAIR_PATH}?${asked.toString()}`;

    return `${NEW_WORKSPACE_PATH}?next=${encodeURIComponent(back)}`;
  }

  const kept = new URLSearchParams();

  for (const [name, as] of KEPT) {
    const value = asked.get(name);

    if (value !== null) {
      kept.set(as, value.slice(0, 100));
    }
  }

  return `${workspacePath(workspace, "/settings/data-sources")}?${kept.toString()}`;
};
