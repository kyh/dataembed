"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import { orpc } from "@/orpc/react";
import { takeStaleTabNotice } from "@/orpc/stale-tab-guard";

import { staleTabNoticeMessage } from "./stale-tab-notice-message";

/** Long enough to read two sentences. */
const NOTICE_DURATION_MS = 10_000;

/**
 * After a tab left a page because it was out of date (`createStaleTabGuard`), says why on the
 * page it landed on: the notice it left in sessionStorage is taken once, and shown once the
 * person's workspaces are known. Renders nothing; mounted once, by the app layout.
 */
export const StaleTabNotice = () => {
  const queryClient = useQueryClient();
  useEffect(() => {
    // Taken (and removed) here, so a second run of this effect finds nothing to show twice.
    const notice = takeStaleTabNotice(() => window.sessionStorage, Date.now());
    if (notice === null) {
      return;
    }
    const show = async () => {
      try {
        const { workspaces } = await queryClient.fetchQuery(
          orpc.workspace.list.queryOptions({ input: {} }),
        );
        const message = staleTabNoticeMessage(notice, workspaces);
        toast[message.tone](message.text, { duration: NOTICE_DURATION_MS });
      } catch {
        // Without the list there is nothing reliable to say; the page itself shows where they are.
      }
    };
    void show();
  }, [queryClient]);
  return null;
};
