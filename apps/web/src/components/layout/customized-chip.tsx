"use client";

import { Button } from "@repo/ui/components/button";

import { useLayoutEditorContext } from "./layout-editor";

/**
 * "Customized for you · Reset": shown while the viewer's own layer changes the page (and they
 * aren't editing it), at every width; Reset empties their layer, so the page shows everyone's
 * layout again.
 */
export const CustomizedChip = () => {
  const { editing, layout, reset } = useLayoutEditorContext();
  if (editing !== null || !layout.layers.me.customized) {
    return null;
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
      Customized for you
      <span aria-hidden="true">·</span>
      <Button variant="link" size="xs" className="h-auto p-0" onClick={() => reset("me")}>
        Reset
      </Button>
    </span>
  );
};
