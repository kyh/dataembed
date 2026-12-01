import { createContext, use } from "react";

export const WorkspaceSlug = createContext<string | null>(null);

export const useWorkspaceSlug = () => {
  const slug = use(WorkspaceSlug);

  if (slug === null) {
    throw new Error("useWorkspaceSlug is only for the pages of a workspace.");
  }

  return slug;
};
