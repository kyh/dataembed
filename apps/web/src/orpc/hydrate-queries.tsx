"use client";

import { HydrationBoundary, useQueryClient } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { adoptPrefetched } from "./adopt-prefetched.ts";

export const HydrateQueries = ({
  children,
  state,
}: {
  children: ReactNode;
  state: DehydratedState;
}) => {
  adoptPrefetched(useQueryClient(), state);

  return <HydrationBoundary state={state}>{children}</HydrationBoundary>;
};
