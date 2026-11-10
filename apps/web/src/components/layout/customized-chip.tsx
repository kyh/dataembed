"use client";

import { Button } from "@repo/ui/components/button";

import { useMayCall } from "@repo/plugin-sdk/app";

import { useLayoutEditorContext } from "./layout-editor";

interface JustMeChipProps {
  /** Whose version shows, where the page names it otherwise (a workspace plugin's version). */
  label?: string;
  onReset: () => void;
  onSaveForEveryone?: () => void;
  pending?: boolean;
}

export const JustMeChip = ({
  label = "Just me",
  onReset,
  onSaveForEveryone,
  pending = false,
}: JustMeChipProps) => (
  <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
    {label}
    {onSaveForEveryone ? (
      <>
        <span aria-hidden="true">·</span>
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0"
          disabled={pending}
          onClick={onSaveForEveryone}
        >
          Save for everyone
        </Button>
      </>
    ) : null}
    <span aria-hidden="true">·</span>
    <Button variant="link" size="xs" className="h-auto p-0" disabled={pending} onClick={onReset}>
      Reset
    </Button>
  </span>
);

/** Hidden while editing. */
export const CustomizedChip = () => {
  const { layout, mode, reset, saveForEveryone } = useLayoutEditorContext();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  if (mode.kind !== "viewing" || !layout.layers.me.customized) {
    return null;
  }
  return (
    <JustMeChip
      onReset={() => reset("me")}
      onSaveForEveryone={mayShare ? () => saveForEveryone() : undefined}
    />
  );
};
