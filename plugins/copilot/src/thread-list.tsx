"use client";

import { useMutation } from "@tanstack/react-query";
import { MessageSquareIcon, Trash2Icon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import { TimeAgo, useHost } from "@repo/plugin-sdk/app";

interface ThreadListProps {
  activeId: string | null;
  isPending: boolean;
  /** Why the list failed to load, if it did. */
  loadError: Error | null;
  onDeleted: (threadId: string) => void;
  onOpen: (thread: AgentThread) => void;
  threads: readonly AgentThread[];
}

/** The person's copilot conversations, the most recent first: open or delete one. */
export const ThreadList = ({
  activeId,
  isPending,
  loadError,
  onDeleted,
  onOpen,
  threads,
}: ThreadListProps) => {
  const { orpc, slug } = useHost();
  const remove = useMutation(
    orpc.agent.delete.mutationOptions({
      onSuccess: ({ thread }) => {
        onDeleted(thread.id);
      },
    }),
  );

  const confirmDelete = (thread: AgentThread) => {
    alertDialog.open("Delete this conversation?", {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ thread: thread.id, workspace: slug });
        },
        variant: "destructive",
      },
      description: `“${thread.title}” and its history will be gone for good. Changes the copilot made stay.`,
    });
  };

  if (isPending) {
    return (
      <div className="flex flex-col gap-2 p-3">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    );
  }
  if (loadError) {
    return (
      <p className="p-4 text-sm text-muted-foreground">Couldn&apos;t load your conversations.</p>
    );
  }
  if (threads.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
        <MessageSquareIcon className="size-5" aria-hidden="true" />
        No conversations yet.
      </div>
    );
  }
  return (
    <ul aria-label="Conversations" className="flex flex-col gap-px p-2">
      {threads.map((thread) => (
        <li key={thread.id} className="flex items-center gap-1">
          <button
            type="button"
            aria-current={thread.id === activeId ? "true" : undefined}
            onClick={() => onOpen(thread)}
            className={cn(
              "flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50",
              thread.id === activeId && "bg-accent",
            )}
          >
            <span className="w-full truncate text-sm">{thread.title}</span>
            <TimeAgo value={thread.updatedAt} className="text-xs text-muted-foreground" />
          </button>
          <button
            type="button"
            aria-label={`Delete ${thread.title}`}
            onClick={() => confirmDelete(thread)}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Trash2Icon className="size-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
};
