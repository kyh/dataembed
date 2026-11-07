"use client";

import { useQuery } from "@tanstack/react-query";

import type { PluginHost } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";

/** How often a view showing the notice asks again: nothing else tells the welcome eve is back. */
export const OUTAGE_RECHECK_MS = 10_000;

export interface CopilotOutage {
  /** Why nothing can reach the copilot now, in words for the person; null while nothing says so. */
  message: string | null;
  recheck: () => void;
}

/** The copilot plugin's own state: read afresh as a view opens, and again while it's unavailable. */
export const copilotStateQuery = (orpc: PluginHost["orpc"]) =>
  orpc.plugins.get.queryOptions({
    input: { pluginId: "copilot" },
    refetchInterval: ({ state }) =>
      state.data?.plugin.state === "unavailable" ? OUTAGE_RECHECK_MS : false,
    staleTime: 0,
  });

/**
 * Whether the copilot is out, as its plugin reads it. eve's client retries opening a stream for
 * about 40 s before it reports anything, and offers no way to shorten that, so this is how the
 * panel knows sooner. It only adds a notice, which goes once eve answers: the suggestions return,
 * and a conversation still retrying reconnects. One whose client gave up waits for Try again.
 */
export const useCopilotOutage = (): CopilotOutage => {
  const { orpc } = useHost();
  const { data, refetch } = useQuery(copilotStateQuery(orpc));
  return {
    message: data?.plugin.state === "unavailable" ? data.plugin.stateMessage : null,
    recheck: () => {
      void refetch();
    },
  };
};
