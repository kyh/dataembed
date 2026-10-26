"use client";

import { Button } from "@repo/ui/components/button";

/** Reloads the page, for a tab that is out of date (a CONFLICT from the server). */
export const reloadPage = () => window.location.reload();

/** Reloads the page: the answer for a tab that is out of date (a CONFLICT from the server). */
export const ReloadButton = ({ size = "sm" }: { size?: "sm" | "xs" }) => (
  <Button variant="outline" size={size} onClick={reloadPage}>
    Reload
  </Button>
);
