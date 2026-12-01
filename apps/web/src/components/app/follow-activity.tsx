"use client";

import type { ActivityKind } from "@repo/contract/activity/activity-schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const FOLLOW_MS = 10_000;

const CHANGES_DATA: ActivityKind[] = [
  "record_created",
  "record_updated",
  "record_deleted",
  "records_imported",
  "records_seeded",
  "records_unseeded",
  "schema_changed",
  "sql_executed",
];

const followKey = (workspace: string) => ["follow-activity", workspace] as const;

/**
 * What others change (teammates, automations, outside agents) reaches this page: while it is in
 * view, the newest data change is read every few seconds, and a new one reads records, objects,
 * data sources, activity and jobs again. A frame panel gets that as its `invalidate`.
 */
export const FollowActivity = () => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();

  useQuery({
    queryFn: async () => {
      const page = await orpc.activity.list.call({ kinds: CHANGES_DATA, limit: 1, workspace });
      const newest = page.entries[0]?.id ?? null;
      const known = queryClient.getQueryData<string | null>(followKey(workspace));

      if (known !== undefined && known !== newest) {
        await Promise.all(
          [
            orpc.records.key(),
            orpc.objects.key(),
            orpc.dataSources.key(),
            orpc.activity.key(),
            orpc.jobs.key(),
            orpc.automations.key(),
          ].map(async (queryKey) => {
            await queryClient.invalidateQueries({ queryKey });
          }),
        );
      }

      return newest;
    },
    queryKey: followKey(workspace),
    refetchInterval: FOLLOW_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });

  return null;
};
