import { workspacePath } from "@repo/contract/workspace/workspace-paths";

/** Home names the object whose views it offers, else the first listed. */
export const DATA_PARAM = "data";

export const viewsHref = (workspace: string, objectSlug: string) =>
  `${workspacePath(workspace)}?${DATA_PARAM}=${encodeURIComponent(objectSlug)}` satisfies `/${string}`;

/** Set on the way from connecting some data, so picking a view reads as the step after. */
export const STEP_PARAM = "step";

export const startingHref = (workspace: string, objectSlug: string) =>
  `${viewsHref(workspace, objectSlug)}&${STEP_PARAM}=view` satisfies `/${string}`;
