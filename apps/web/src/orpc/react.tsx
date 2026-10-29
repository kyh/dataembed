"use client";

import { useMemo } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { serveWorkspace } from "./client";
import { createQueryClient } from "./query-client";

/** A query client whose calls act in `workspace` (null: in none). */
const createWorkspaceQueryClient = (
  workspace: string | null,
  environment: "browser" | "server",
) => {
  const queryClient = createQueryClient(environment);
  if (workspace !== null) {
    serveWorkspace(queryClient, workspace);
  }
  return queryClient;
};

/** The browser's query clients: one for the pages outside any workspace, one per workspace. */
const browserQueryClients = new Map<string | null, QueryClient>();

/**
 * The query client of the pages of `workspace` (null: the pages outside any). In the browser, one
 * per workspace for the tab's life, so going back to a workspace finds its cache; on the server,
 * a new one per render (each request renders afresh).
 */
export const useQueryClientFor = (workspace: string | null) => {
  const rendered = useMemo(
    () => (typeof window === "undefined" ? createWorkspaceQueryClient(workspace, "server") : null),
    [workspace],
  );
  if (rendered !== null) {
    return rendered;
  }
  let queryClient = browserQueryClients.get(workspace);
  if (queryClient === undefined) {
    queryClient = createWorkspaceQueryClient(workspace, "browser");
    browserQueryClients.set(workspace, queryClient);
  }
  return queryClient;
};

/** The query client of the pages outside any workspace (signing in, an invitation, the docs). */
export const ORPCReactProvider = (props: { children: React.ReactNode }) => (
  <QueryClientProvider client={useQueryClientFor(null)}>{props.children}</QueryClientProvider>
);
