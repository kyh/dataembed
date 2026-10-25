"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquareIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Input } from "@repo/ui/components/input";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { AgentThread } from "@repo/contract/ai/ai-schema";
import { ReloadButton } from "@/components/app/reload-button";
import { routeErrorKind } from "@/components/app/route-error-kind";
import { TimeAgo } from "@/components/app/time-ago";
import { orpc } from "@/orpc/react";

const RenameInput = ({ onDone, thread }: { onDone: () => void; thread: AgentThread }) => {
  const queryClient = useQueryClient();
  const rename = useMutation(
    orpc.agent.renameThread.mutationOptions({
      onError: (error) => toast.error(error.message),
      onSettled: onDone,
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.agent.listThreads.key() }),
    }),
  );
  const save = (title: string) => {
    const trimmed = title.trim();
    if (trimmed.length === 0 || trimmed === thread.title) {
      onDone();
      return;
    }
    rename.mutate({ threadId: thread.id, title: trimmed });
  };
  return (
    <Input
      autoFocus
      aria-label="Conversation title"
      defaultValue={thread.title}
      maxLength={120}
      disabled={rename.isPending}
      className="h-8"
      onBlur={(event) => save(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          save(event.currentTarget.value);
        } else if (event.key === "Escape") {
          onDone();
        }
      }}
    />
  );
};

interface ThreadListProps {
  activeId: string | null;
  /** Why the list failed to load, if it did. */
  loadError: Error | null;
  isPending: boolean;
  onDeleted: (threadId: string) => void;
  onOpen: (thread: AgentThread) => void;
  threads: AgentThread[];
}

/** The person's copilot conversations, newest first: open, rename or delete one. */
export const ThreadList = ({
  activeId,
  loadError,
  isPending,
  onDeleted,
  onOpen,
  threads,
}: ThreadListProps) => {
  const queryClient = useQueryClient();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const remove = useMutation(
    orpc.agent.deleteThread.mutationOptions({
      onError: (error) => toast.error(error.message),
      onSuccess: async (_result, variables) => {
        onDeleted(variables.threadId);
        await queryClient.invalidateQueries({ queryKey: orpc.agent.listThreads.key() });
      },
    }),
  );

  const confirmDelete = (thread: AgentThread) => {
    alertDialog.open("Delete this conversation?", {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ threadId: thread.id });
        },
      },
      description: `“${thread.title}” and its messages will be gone for good. Changes the copilot made to records stay.`,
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
    return routeErrorKind(loadError) === "stale" ? (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground">
        <p>This tab is out of date.</p>
        <ReloadButton />
      </div>
    ) : (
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
        <li key={thread.id} className="group/thread flex items-center gap-1">
          {renamingId === thread.id ? (
            <RenameInput thread={thread} onDone={() => setRenamingId(null)} />
          ) : (
            <>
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
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`Options for ${thread.title}`}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <MoreHorizontalIcon className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem onClick={() => setRenamingId(thread.id)}>
                    <PencilIcon />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => confirmDelete(thread)}>
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </li>
      ))}
    </ul>
  );
};
