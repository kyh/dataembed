"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { Skeleton } from "@repo/ui/components/skeleton";

import { describeLayoutOp } from "@repo/contract/layout/apply-layout-ops";
import type {
  Audience,
  Layout,
  LayoutRevision,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
import { TimeAgo } from "@/components/app/time-ago";
import { orpc } from "@/orpc/client";

const titleIn = (layout: Layout) => (id: string) =>
  layout.contributions.find((contribution) => contribution.id === id)?.title ?? id;

/** What a version changed, one line per op ("Hide Related records"), or the version it restored. */
const changeLines = ({ change }: LayoutRevision, layout: Layout): string[] =>
  change.kind === "restore"
    ? [`Restored version ${change.from}`]
    : change.ops.map((op) => describeLayoutOp(op, titleIn(layout)));

/**
 * A layer's saved versions, newest first: who changed it, when and what; Restore makes an earlier
 * one current again (as a new version, so it can be undone too).
 */
export const LayoutHistorySheet = ({
  audience,
  onClose,
  stored,
  target,
}: {
  audience: Audience;
  onClose: () => void;
  /** The layout as stored (its layers' revisions, its sections' titles). */
  stored: Layout;
  target: LayoutTarget;
}) => {
  const history = useQuery(orpc.layouts.history.queryOptions({ input: { ...target, audience } }));
  const restore = useMutation(orpc.layouts.restore.mutationOptions());
  const current = stored.layers[audience].revision;
  const revisions = history.data?.revisions ?? [];
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>History</SheetTitle>
          <SheetDescription>
            {audience === "me"
              ? "Your own changes to this page. The last 50 versions are kept."
              : "Changes to this page for everyone. The last 50 versions are kept."}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-2 px-4 pb-4">
          {history.isPending ? <Skeleton className="h-16" /> : null}
          {history.isError ? (
            <p className="text-sm text-destructive">The history couldn&apos;t load.</p>
          ) : null}
          {history.isSuccess && revisions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : null}
          <ol className="flex flex-col gap-2">
            {revisions.map((revision) => (
              <li key={revision.revision} className="flex flex-col gap-1 rounded-md border p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{revision.actor.name}</span>
                  <TimeAgo value={revision.createdAt} />
                  <span className="ml-auto">Version {revision.revision}</span>
                </div>
                <ul className="text-sm">
                  {changeLines(revision, stored).map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
                {revision.revision === current ? null : (
                  <Button
                    variant="outline"
                    size="xs"
                    className="self-start"
                    loading={restore.isPending && restore.variables.to === revision.revision}
                    disabled={restore.isPending}
                    onClick={() =>
                      restore.mutate({
                        ...target,
                        audience,
                        revision: current,
                        to: revision.revision,
                      })
                    }
                  >
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </div>
      </SheetContent>
    </Sheet>
  );
};
