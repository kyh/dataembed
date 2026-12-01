"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { createQueryClient } from "./query-client.ts";

let browserQueryClient: QueryClient | undefined;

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
