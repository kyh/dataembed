"use client";

import { Button } from "@repo/ui/components/button";

import { useLayoutEditorContext } from "./layout-editor.tsx";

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
  <span className="inline-flex shrink-0 items-center text-xs whitespace-nowrap text-subtle-foreground">
    <span className="pe-1">{label}</span>
    {onSaveForEveryone ? (
      <Button
        variant="ghost"
        size="sm"
        className="px-2"
        disabled={pending}
        onClick={onSaveForEveryone}
      >
        Save for everyone
      </Button>
    ) : null}
    <Button variant="ghost" size="sm" className="px-2" disabled={pending} onClick={onReset}>
      Reset
    </Button>
  </span>
);

/** Hidden while editing. */
export const LayoutJustMeChip = () => {
  const { layout, mode, resetMine, saveForEveryone, saving, sharing } = useLayoutEditorContext();

  if (mode.kind !== "viewing" || !layout.layers.me.customized) {
    return null;
  }

  return (
    <JustMeChip
      onReset={resetMine}
      onSaveForEveryone={
        saveForEveryone &&
        (() => {
          saveForEveryone();
        })
      }
      pending={saving || sharing}
    />
  );
};
