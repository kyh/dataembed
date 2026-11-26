import type { ReactNode } from "react";

/** Whether React renders anything for a node: what `{node && …}` meant, without its `0`. */
export const hasContent = (node: ReactNode) =>
  node !== undefined && node !== null && node !== false && node !== true && node !== "";
