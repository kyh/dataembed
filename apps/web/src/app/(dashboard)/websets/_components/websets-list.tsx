"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/components/sonner";
import { Spinner } from "@repo/ui/components/spinner";

import { formatDate } from "@/lib/format";
import { orpc } from "@/orpc/react";
import { SESSION_STATUS_LABELS } from "@/app/results/[sessionId]/_components/webset-types";

interface SessionTarget {
  id: string;
  name: string;
}

export const WebsetsList = () => {
  const queryClient = useQueryClient();
  const [renameTarget, setRenameTarget] = useState<SessionTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionTarget | null>(null);

  const sessionsQuery = useQuery(orpc.search.listSessions.queryOptions({ input: { limit: 50 } }));

  // Partial-match key: the live query's input is { limit: 50 }, and a full
  // queryKey() with no input would match nothing.
  const invalidateSessions = () =>
    queryClient.invalidateQueries({ queryKey: orpc.search.listSessions.key() });

  const deleteMutation = useMutation(
    orpc.search.deleteSession.mutationOptions({
      onError: (error) => toast.error(error.message || "Couldn't delete this webset."),
      onSuccess: invalidateSessions,
    }),
  );
  const renameMutation = useMutation(
    orpc.search.renameSession.mutationOptions({
      onError: (error) => toast.error(error.message || "Couldn't rename this webset."),
      onSuccess: invalidateSessions,
    }),
  );

  const openRename = (target: SessionTarget) => {
    setRenameValue(target.name);
    setRenameTarget(target);
  };

  const submitRename = () => {
    if (!renameTarget) {
      return;
    }
    const title = renameValue.trim();
    if (title.length === 0 || title.length > 120) {
      return;
    }
    renameMutation.mutate(
      { sessionId: renameTarget.id, title },
      { onSuccess: () => setRenameTarget(null) },
    );
  };

  const confirmDelete = () => {
    if (!deleteTarget) {
      return;
    }
    deleteMutation.mutate(
      { sessionId: deleteTarget.id },
      { onSuccess: () => setDeleteTarget(null) },
    );
  };

  if (sessionsQuery.isPending) {
    return (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  }

  const sessions = sessionsQuery.data?.sessions ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Websets</h1>
        <Button render={<Link href="/new" />}>New webset</Button>
      </div>

      {sessions.length === 0 ? (
        <p className="text-muted-foreground py-12 text-center text-sm">
          No websets yet. Create one to get started.
        </p>
      ) : (
        <div className="divide-y rounded-md border">
          {sessions.map((session) => {
            const displayName = session.title ?? session.originalQuery;

            return (
              <div key={session.id} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <Link
                    href={`/results/${session.id}`}
                    className="block truncate font-medium hover:underline"
                  >
                    {displayName}
                  </Link>
                  <p className="text-muted-foreground text-xs">
                    {SESSION_STATUS_LABELS[session.status]} · {session.resultCount} results ·{" "}
                    {formatDate(session.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openRename({ id: session.id, name: displayName })}
                  >
                    Rename
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDeleteTarget({ id: session.id, name: displayName })}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AlertDialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Rename webset</AlertDialogTitle>
          </AlertDialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              submitRename();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="webset-title">Title</Label>
              <Input
                id="webset-title"
                value={renameValue}
                maxLength={120}
                onChange={(event) => setRenameValue(event.target.value)}
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button
                type="submit"
                loading={renameMutation.isPending}
                disabled={renameValue.trim().length === 0}
              >
                Save
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete webset?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deleteTarget?.name}&rdquo; and all of its results will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              loading={deleteMutation.isPending}
              onClick={confirmDelete}
            >
              Delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
