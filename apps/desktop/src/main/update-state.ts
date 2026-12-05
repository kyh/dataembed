import type { DesktopUpdateState } from "@repo/contract/bridge/desktop-shell-schema";

/** Whether the session holds an update a new check must not drop. */
export const holdsUpdate = (state: DesktopUpdateState) =>
  state.status === "downloading" || state.status === "downloaded" || state.status === "installing";

/** A download's progress as a whole percent, 0 to 100, 0 while its size is unknown. */
export const percentOf = (received: number, total: number) =>
  total <= 0 ? 0 : Math.min(100, Math.floor((received * 100) / total));
