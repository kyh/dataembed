"use client";

import { useEffect, useRef } from "react";
import { SlidersHorizontalIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";

import { useMayCall } from "@repo/plugin-sdk/app";

import { useLayoutEditorContext } from "./layout-editor";

/**
 * Starts the page's edit mode, from `md` up, for people who may change layouts. It reads the
 * viewer's role (`useMayCall`), so wherever it renders `workspace.get` is settled in the page's
 * hydration scope: the server renders it exactly as the hydrated page does. It is disabled while
 * another layout is in edit mode (one at a time). When editing ends, focus comes back to it.
 */
export const CustomizeButton = ({ label = "Customize" }: { label?: string }) => {
  const { dispatch, draft, editingElsewhere } = useLayoutEditorContext();
  const mayCustomize = useMayCall(["layouts", "update"]);
  const button = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) {
      button.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);
  if (!mayCustomize) {
    return null;
  }
  return (
    <Button
      ref={button}
      variant="outline"
      size="sm"
      className="hidden md:inline-flex"
      disabled={editing || editingElsewhere}
      onClick={() => dispatch({ type: "start" })}
    >
      <SlidersHorizontalIcon />
      {label}
    </Button>
  );
};
