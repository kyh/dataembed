"use client";

import { Button } from "@repo/ui/components/button";

import { useLayoutEditorContext } from "./layout-editor";

/**
 * "Customized for you · Reset": shown while the viewer's own layer changes the page (and they
 * aren't editing it), at every width; Reset saves an empty layer of theirs, so the page shows
 * everyone's layout again. It can be undone from the layout's history.
 */
export const CustomizedChip = () => {
  const { draft, reset, resetting, stored } = useLayoutEditorContext();
  if (draft !== null || !stored.layers.me.customized) {
    return null;
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
      Customized for you
      <span aria-hidden="true">·</span>
      <Button
        variant="link"
        size="xs"
        className="h-auto p-0"
        disabled={resetting}
        onClick={() => reset("me")}
      >
        Reset
      </Button>
    </span>
  );
};
