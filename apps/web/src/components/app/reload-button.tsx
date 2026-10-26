"use client";

import { Button } from "@repo/ui/components/button";

import { reloadStaleTab } from "@/orpc/react";

/**
 * Reloads the page, for a tab that is out of date (a CONFLICT from the server). From a page of
 * the old workspace's own (a record, say) it opens home instead (`reloadStaleTab`).
 */
export const reloadPage = () => reloadStaleTab();

/** Reloads the page: the answer for a tab that is out of date (a CONFLICT from the server). */
export const ReloadButton = ({ size = "sm" }: { size?: "sm" | "xs" }) => (
  <Button variant="outline" size={size} onClick={reloadPage}>
    Reload
  </Button>
);
