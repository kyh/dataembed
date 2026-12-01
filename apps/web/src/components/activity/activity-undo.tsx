"use client";

import type { ActivityUndoProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { Undo2Icon } from "lucide-react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

/**
 * The feeds' one undo control. It stays loading until the activity it invalidates is read again,
 * when the entry reads "Undone by"; a refusal is the mutation's error toast.
 */
export const ActivityUndo = ({ className, entry }: ActivityUndoProps) => {
  const workspace = useWorkspaceSlug();
  const undo = useMutation(orpc.activity.undo.mutationOptions());

  switch (entry.undo.state) {
    case "undoable": {
      return (
        <Button
          variant="ghost"
          size="xs"
          className={cn("text-muted-foreground", className)}
          loading={undo.isPending}
          onClick={() => {
            undo.mutate({ activityIds: [entry.id], workspace });
          }}
        >
          <Undo2Icon />
          Undo
        </Button>
      );
    }

    case "undone": {
      return (
        <span className={cn("text-xs text-muted-foreground", className)}>
          Undone by {entry.undo.by.actorName}
        </span>
      );
    }

    case "refused": {
      return null;
    }

    default: {
      return entry.undo satisfies never;
    }
  }
};
