/**
 * The workspace's activity feed: its latest record events across every object, newest first (the
 * home page's "Recent activity", `records.activity`). One record's whole timeline is
 * `listRecordEvents` (`records.ts`).
 */
import type { ActivityEntry } from "@repo/contract/record/record-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, recordEvent } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";

const ACTIVITY_LIMIT = 20;

/** The workspace's latest record events, in the order they were recorded (newest first). */
export const recentActivity = async (
  workspace: WorkspaceContext,
): Promise<{ activity: ActivityEntry[] }> => {
  const events = await db
    .select({
      actor: recordEvent.actor,
      createdAt: recordEvent.createdAt,
      id: recordEvent.id,
      kind: recordEvent.kind,
      objectId: recordEvent.objectId,
      objectLabel: crmObject.labelSingular,
      recordId: recordEvent.recordId,
    })
    .from(recordEvent)
    .innerJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, recordEvent.organizationId),
        eq(crmObject.id, recordEvent.objectId),
      ),
    )
    .where(eq(recordEvent.organizationId, workspace.organizationId))
    .orderBy(desc(recordEvent.seq))
    .limit(ACTIVITY_LIMIT);
  return {
    activity: events.map((event) => ({
      actorName: event.actor.name,
      createdAt: event.createdAt.toISOString(),
      id: event.id,
      kind: event.kind,
      objectId: event.objectId,
      objectLabel: event.objectLabel,
      recordId: event.recordId,
    })),
  };
};
