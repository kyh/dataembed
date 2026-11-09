"use client";

import { Undo2Icon } from "lucide-react";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";

import type { ActivityEntry } from "@repo/contract/activity/activity-schema";
import { HOME_FEED_SIZE } from "@repo/contract/activity/activity-schema";
import { changedPluginName } from "@repo/contract/plugin/workspace-plugin-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { RecordLink, TimeAgo, useHost } from "@repo/plugin-sdk/app";

type LayerEntry = Extract<ActivityEntry, { kind: "layer_updated" }>;

/** The view an entry is about, by its name now; once it is gone, just "a view". */
const viewOf = (entry: ActivityEntry) =>
  entry.viewName === null ? "a view" : `the ${entry.viewName} view`;

/** What a layer change was to, as the feed names it. */
const targetName = (entry: LayerEntry) => {
  const { target } = entry;
  switch (target.kind) {
    case "view": {
      return viewOf(entry);
    }
    case "home": {
      return "the home page";
    }
    case "shell": {
      return "the sidebar";
    }
    case "record": {
      return `the ${entry.objectLabel?.toLowerCase() ?? "record"} page`;
    }
    case "plugin": {
      const name = changedPluginName(entry);
      return name === null ? "a plugin" : `the ${name} plugin`;
    }
    default: {
      return target satisfies never;
    }
  }
};

/** What an entry did, after its actor's name: a verb, and what it did it to. */
interface EntryPhrase {
  subject: string;
  verb: string;
}

const describe = (entry: ActivityEntry): EntryPhrase => {
  const record = `a ${entry.objectLabel?.toLowerCase() ?? "record"}`;
  switch (entry.kind) {
    case "record_created": {
      return { subject: record, verb: "created" };
    }
    case "record_updated": {
      return { subject: record, verb: entry.revertsId === null ? "updated" : "undid an edit to" };
    }
    case "record_deleted": {
      return { subject: record, verb: "deleted" };
    }
    case "comment": {
      return { subject: record, verb: "commented on" };
    }
    case "layer_updated": {
      return {
        subject: targetName(entry),
        verb: entry.audience === "me" ? "changed, for themselves," : "changed, for everyone,",
      };
    }
    case "view_created": {
      return { subject: `the ${entry.name} view`, verb: "created" };
    }
    case "view_updated": {
      return { subject: viewOf(entry), verb: "changed" };
    }
    case "view_deleted": {
      return { subject: `the ${entry.view.name} view`, verb: "deleted" };
    }
    case "schema_changed": {
      return { subject: entry.summary, verb: "changed the schema:" };
    }
    case "plugin_deleted": {
      return { subject: `the ${entry.name} plugin`, verb: "deleted" };
    }
    case "records_imported": {
      const count = entry.inserted + entry.updated;
      return {
        subject: [formatCount(count), entry.objectLabel?.toLowerCase(), pluralNoun(count, "record")]
          .filter((word) => word !== undefined)
          .join(" "),
        verb: "imported",
      };
    }
    default: {
      return entry satisfies never;
    }
  }
};

/** Undo while the viewer may undo the entry. */
const UndoEntry = ({ id }: { id: string }) => {
  const { orpc, slug } = useHost();
  const undo = useMutation(orpc.activity.undo.mutationOptions());
  return (
    <Button
      variant="ghost"
      size="xs"
      className="shrink-0 text-muted-foreground"
      loading={undo.isPending}
      onClick={() => undo.mutate({ activityIds: [id], workspace: slug })}
    >
      <Undo2Icon />
      Undo
    </Button>
  );
};

/**
 * The workspace's latest activity (`activity.list`, its own read: writes refresh it, not the
 * workspace summary), each record entry opening its record while it still has one, each entry the
 * viewer may undo with its Undo. The home page prefetches it.
 */
export const ActivityPanel = () => {
  const { orpc, slug } = useHost();
  const { entries } = useSuspenseQuery(
    orpc.activity.list.queryOptions({ input: { limit: HOME_FEED_SIZE, workspace: slug } }),
  ).data;
  const { objects } = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace: slug } }),
  ).data;
  const objectsById = new Map(objects.map((object) => [object.id, object]));
  if (entries.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Edits, new records and notes show up here.
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-lg border">
      {entries.map((entry) => {
        const object = entry.objectId === null ? undefined : objectsById.get(entry.objectId);
        const { subject, verb } = describe(entry);
        const recordId = entry.kind === "record_deleted" ? null : entry.recordId;
        const label = (
          <>
            <span className="font-medium">{entry.actor.name}</span>{" "}
            <span className="text-muted-foreground">{verb}</span>{" "}
            <span className="font-medium">{subject}</span>
          </>
        );
        return (
          <li key={entry.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
              <Icon name={object?.icon} className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {object !== undefined && object.primaryKey !== null && recordId !== null ? (
                <RecordLink
                  object={object}
                  recordId={recordId}
                  className="outline-none hover:underline focus-visible:underline"
                >
                  {label}
                </RecordLink>
              ) : (
                label
              )}
            </span>
            {entry.undo.undoable ? <UndoEntry id={entry.id} /> : null}
            <TimeAgo value={entry.createdAt} className="shrink-0 text-xs text-muted-foreground" />
          </li>
        );
      })}
    </ul>
  );
};
