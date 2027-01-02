import { workspacePath } from "@repo/contract/workspace/workspace-paths";

/** Home names the object whose views it offers, else the first listed. */
export const DATA_PARAM = "data";

export const viewsHref = (workspace: string, objectSlug: string) =>
  `${workspacePath(workspace)}?${DATA_PARAM}=${encodeURIComponent(objectSlug)}` satisfies `/${string}`;
