"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Spinner } from "@repo/ui/components/spinner";

import { useTRPC } from "@/trpc/react";

const statusLabel: Record<string, string> = {
  pending: "Pending",
  processing: "Building…",
  completed: "Completed",
  failed: "Failed",
};

const WebsetsPage = () => {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const sessionsQuery = useQuery(trpc.search.listSessions.queryOptions({ limit: 50 }));
  const deleteMutation = useMutation(
    trpc.search.deleteSession.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.search.listSessions.queryKey() }),
    }),
  );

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
          {sessions.map((session) => (
            <div key={session.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <Link
                  href={`/results/${session.id}`}
                  className="block truncate font-medium hover:underline"
                >
                  {session.originalQuery}
                </Link>
                <p className="text-muted-foreground text-xs">
                  {statusLabel[session.status] ?? session.status} · {session.resultCount} results ·{" "}
                  {new Date(session.createdAt).toLocaleDateString()}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate({ sessionId: session.id })}
              >
                Delete
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default WebsetsPage;
