"use client";

import type { SavedQuery } from "@repo/contract/saved-query/saved-query-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookmarkIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

/** Where a saved query's text comes from, as the layers say it. */
export const savedQueryLayer = (query: SavedQuery) => {
  if (query.source === "everyone") {
    return "Everyone";
  }

  return query.overridesEveryone ? "Just me, over everyone's" : "Just me";
};

const firstLine = (sql: string) => sql.split("\n", 1)[0] ?? "";

const useDeleteSavedQuery = () => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayDeleteEveryone = useMayCall(["savedQueries", "deleteForEveryone"]);
  const mine = useMutation(orpc.savedQueries.delete.mutationOptions());
  const everyone = useMutation(orpc.savedQueries.deleteForEveryone.mutationOptions());

  return (query: SavedQuery) => {
    const input = { query: query.id, workspace };

    if (query.source === "me") {
      mine.mutate(input, {
        onSuccess: ({ activityIds }) => {
          offerUndo(
            query.overridesEveryone
              ? `“${query.name}” is everyone's again`
              : `Deleted “${query.name}”`,
            activityIds,
          );
        },
      });

      return;
    }

    if (mayDeleteEveryone) {
      everyone.mutate(input, {
        onSuccess: ({ activityIds }) => {
          offerUndo(`Deleted “${query.name}” for everyone`, activityIds);
        },
      });
    }
  };
};

const SavedQueryRow = ({
  onDelete,
  onOpen,
  query,
}: {
  onDelete: (() => void) | null;
  onOpen: () => void;
  query: SavedQuery;
}) => (
  <li className="group flex items-center gap-1 rounded-md hover:bg-muted">
    <button
      type="button"
      className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={onOpen}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="truncate font-medium">{query.name}</span>
        <Badge variant="outline" className="shrink-0">
          {savedQueryLayer(query)}
        </Badge>
      </span>
      <span className="w-full truncate font-mono text-xs text-muted-foreground">
        {firstLine(query.sql)}
      </span>
    </button>
    {onDelete ? (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={
          query.overridesEveryone ? `Reset “${query.name}” to everyone's` : `Delete “${query.name}”`
        }
        onClick={onDelete}
      >
        {query.overridesEveryone ? <RotateCcwIcon /> : <Trash2Icon />}
      </Button>
    ) : null}
  </li>
);

/** The queries the person saved and those saved for everyone: open one, or delete it. */
export const SavedQueriesMenu = ({ onOpen }: { onOpen: (query: SavedQuery) => void }) => {
  const workspace = useWorkspaceSlug();
  const [open, setOpen] = useState(false);
  const mayDeleteEveryone = useMayCall(["savedQueries", "deleteForEveryone"]);
  const remove = useDeleteSavedQuery();

  const saved = readStateOf(
    useQuery(orpc.savedQueries.list.queryOptions({ input: { workspace } })),
  );

  const renderList = () => {
    if (saved.kind !== "ready") {
      return <ReadFallback read={saved} />;
    }

    if (saved.data.queries.length === 0) {
      return (
        <p className="px-2 py-1.5 text-muted-foreground">
          No saved queries yet. Save the one in the editor to keep it here.
        </p>
      );
    }

    return (
      <ul className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
        {saved.data.queries.map((query) => (
          <SavedQueryRow
            key={query.id}
            query={query}
            onOpen={() => {
              setOpen(false);
              onOpen(query);
            }}
            onDelete={
              query.source === "me" || mayDeleteEveryone
                ? () => {
                    remove(query);
                  }
                : null
            }
          />
        ))}
      </ul>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" />}>
        <BookmarkIcon />
        Saved
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-2 p-2">
        <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">Saved queries</p>
        {renderList()}
      </PopoverContent>
    </Popover>
  );
};
