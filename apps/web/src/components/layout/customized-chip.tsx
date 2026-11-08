"use client";

import { Button } from "@repo/ui/components/button";

import { useMayCall } from "@repo/plugin-sdk/app";

import { useLayoutEditorContext } from "./layout-editor";

interface JustMeChipProps {
  /** Puts what the viewer changed back to everyone's. */
  onReset: () => void;
  /** Makes the viewer's changes everyone's; absent for whoever may not (owners and admins may). */
  onSaveForEveryone?: () => void;
}

/**
 * "Just me · Save for everyone · Reset": what the viewer sees differs from everyone's, by their
 * own changes. Shown at every width.
 */
export const JustMeChip = ({ onReset, onSaveForEveryone }: JustMeChipProps) => (
  <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
    Just me
    {onSaveForEveryone ? (
      <>
        <span aria-hidden="true">·</span>
        <Button variant="link" size="xs" className="h-auto p-0" onClick={onSaveForEveryone}>
          Save for everyone
        </Button>
      </>
    ) : null}
    <span aria-hidden="true">·</span>
    <Button variant="link" size="xs" className="h-auto p-0" onClick={onReset}>
      Reset
    </Button>
  </span>
);

/**
 * The page layout's `JustMeChip`: shown while the viewer's own layer changes the page (and they
 * aren't editing it). Reset empties their layer; Save for everyone makes it everyone's.
 */
export const CustomizedChip = () => {
  const { editing, layout, reset, saveForEveryone } = useLayoutEditorContext();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  if (editing !== null || !layout.layers.me.customized) {
    return null;
  }
  return (
    <JustMeChip
      onReset={() => reset("me")}
      onSaveForEveryone={mayShare ? () => saveForEveryone() : undefined}
    />
  );
};
