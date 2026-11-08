"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { createQueryClient } from "./query-client";

let browserQueryClient: QueryClient | undefined;

/**
 * The browser keeps one query client for the tab's life (every workspace's reads are keyed by its
 * slug, so they never mix); the server makes one per render, as each request renders afresh.
 */
const getQueryClient = () => {
  if (typeof window === "undefined") {
    return createQueryClient("server");
  }
  browserQueryClient ??= createQueryClient("browser");
  return browserQueryClient;
};

export const ORPCReactProvider = (props: { children: React.ReactNode }) => (
  <QueryClientProvider client={getQueryClient()}>{props.children}</QueryClientProvider>
);
