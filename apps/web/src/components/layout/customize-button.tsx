"use client";

import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { cn } from "cn";
import { SlidersHorizontalIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useLayoutEditorContext } from "./layout-editor.tsx";

/**
 * Starts the page's edit mode, from `md` up, for people who may change layouts. It reads the
 * viewer's role (`useMayCall`), so wherever it renders `workspaces.get` is settled in the page's
 * hydration scope: the server renders it exactly as the hydrated page does. It is disabled while
 * another layout is in edit mode (one at a time). `iconOnly` draws the icon alone, named by `label`;
 * `className` adds to its look, as the rail's buttons do.
 */
export const CustomizeButton = ({
  className,
  iconOnly = false,
  label = "Customize",
}: {
  className?: string;
  iconOnly?: boolean;
  label?: string;
}) => {
  const { dispatch, mode } = useLayoutEditorContext();
  const mayCustomize = useMayCall(["layouts", "update"]);
  const button = useRef<HTMLButtonElement>(null);
  const inEditMode = mode.kind !== "viewing";
  const wasEditing = useRef(inEditMode);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus, which comes back to the button when editing ends: the edit controls that held it go with that render, and only then is the button enabled again
  useEffect(() => {
    if (wasEditing.current && !inEditMode) {
      button.current?.focus();
    }

    wasEditing.current = inEditMode;
  }, [inEditMode]);

  if (!mayCustomize) {
    return null;
  }

  return (
    <Button
      ref={button}
      variant={iconOnly ? "ghost" : "secondary"}
      size={iconOnly ? "icon-sm" : "sm"}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={cn("hidden md:inline-flex", iconOnly && "text-subtle-foreground", className)}
      disabled={mode.kind !== "viewing" || mode.blocked !== null}
      onClick={() => {
        dispatch({ type: "start" });
      }}
    >
      <SlidersHorizontalIcon />
      {iconOnly ? null : label}
    </Button>
  );
};
