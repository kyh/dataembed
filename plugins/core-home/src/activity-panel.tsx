"use client";

import type { ActivityEntry } from "@repo/contract/activity/activity-schema";
import { changedPluginName } from "@repo/contract/plugin/workspace-plugin-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { ActivityUndo, RecordLink, TimeAgo, useHost, useObjects } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { Tile } from "@repo/ui/components/tile";
import { useSuspenseQuery } from "@tanstack/react-query";

type LayerEntry = Extract<ActivityEntry, { kind: "layer_updated" }>;

const viewOf = (entry: ActivityEntry) =>
  entry.viewName === null ? "a view" : `the ${entry.viewName} view`;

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
      const name = entry.cleared === true ? null : changedPluginName(entry);

      return name === null ? "a plugin" : `the ${name} plugin`;
    }

    case "sql": {
      return "the saved queries";
    }

    default: {
      return target satisfies never;
    }
  }
};

interface EntryPhrase {
  subject: string;
  verb: string;
}

type SettingsEntry = Extract<ActivityEntry, { kind: "field_updated" | "object_updated" }>;

const settingsPhrase = (entry: SettingsEntry) =>
  ({
    subject: `the ${entry.name} ${entry.kind === "field_updated" ? "field" : "object"}`,
    verb: entry.revertsActivityId === null ? "changed" : "undid a change to",
  }) satisfies EntryPhrase;

const orderPhrase = (entry: Extract<ActivityEntry, { kind: "order_updated" }>) =>
  ({
    subject:
      entry.list === "objects"
        ? "the objects"
        : `the ${entry.objectLabel ?? "object's"} ${entry.list}`,
    verb: entry.revertsActivityId === null ? "reordered" : "undid a reorder of",
  }) satisfies EntryPhrase;

const describeChange = (entry: Exclude<ActivityEntry, { kind: BatchKind }>) => {
  const record = `a ${entry.objectLabel?.toLowerCase() ?? "record"}`;

  switch (entry.kind) {
    case "record_created": {
      return { subject: record, verb: "created" } satisfies EntryPhrase;
    }

    case "record_updated": {
      return {
        subject: record,
        verb: entry.revertsActivityId === null ? "updated" : "undid an edit to",
      } satisfies EntryPhrase;
    }

    case "record_deleted": {
      return { subject: record, verb: "deleted" } satisfies EntryPhrase;
    }

    case "note_added": {
      return { subject: record, verb: "added a note to" } satisfies EntryPhrase;
    }

    case "layer_updated": {
      return {
        subject: `${targetName(entry)} ${entry.audience === "me" ? "for themselves" : "for everyone"}`,
        verb: "changed",
      } satisfies EntryPhrase;
    }

    case "view_created": {
      return { subject: `the ${entry.name} view`, verb: "created" } satisfies EntryPhrase;
    }

    case "view_updated": {
      return { subject: viewOf(entry), verb: "changed" } satisfies EntryPhrase;
    }

    case "view_deleted": {
      return { subject: `the ${entry.view.name} view`, verb: "deleted" } satisfies EntryPhrase;
    }

    case "schema_changed": {
      return { subject: entry.summary, verb: "changed the schema:" } satisfies EntryPhrase;
    }

    case "plugin_deleted": {
      return { subject: `the ${entry.name} plugin`, verb: "deleted" } satisfies EntryPhrase;
    }

    case "field_updated":
    case "object_updated": {
      return settingsPhrase(entry);
    }

    case "order_updated": {
      return orderPhrase(entry);
    }

    case "sql_executed": {
      const rows = entry.statements.reduce((total, { rowCount }) => total + (rowCount ?? 0), 0);
      const statements = entry.statements.map(({ command }) => command);

      return {
        subject: `${[...new Set(statements)].join(", ")} on ${entry.dataSource.name} (${formatCount(rows)} ${pluralNoun(rows, "row")})`,
        verb: "ran SQL:",
      } satisfies EntryPhrase;
    }

    default: {
      return entry satisfies never;
    }
  }
};

const BATCH_KINDS = [
  "records_imported",
  "records_seeded",
  "records_unseeded",
  "view_published",
  "view_unpublished",
] as const;

type BatchKind = (typeof BATCH_KINDS)[number];

type BatchEntry = Extract<ActivityEntry, { kind: BatchKind }>;

const isBatch = (entry: ActivityEntry): entry is BatchEntry =>
  BATCH_KINDS.some((kind) => kind === entry.kind);

const countedRecords = (entry: BatchEntry, count: number, test: boolean) =>
  [
    formatCount(count),
    test ? "test" : undefined,
    entry.objectLabel?.toLowerCase(),
    pluralNoun(count, "record"),
  ]
    .filter((word) => word !== undefined)
    .join(" ");

const batchPhrase = (entry: BatchEntry) => {
  switch (entry.kind) {
    case "records_imported": {
      const count = entry.inserted + entry.updated;

      return {
        subject: countedRecords(entry, count, false),
        verb: "imported",
      } satisfies EntryPhrase;
    }

    case "records_seeded": {
      return {
        subject: countedRecords(entry, entry.count, true),
        verb: "seeded",
      } satisfies EntryPhrase;
    }

    case "records_unseeded": {
      return {
        subject: countedRecords(entry, entry.count, true),
        verb: "undid a seed of",
      } satisfies EntryPhrase;
    }

    case "view_published": {
      return {
        subject: `a public link, “${entry.name}”, to the ${entry.viewName ?? "deleted"} view`,
        verb: entry.revertsActivityId === null ? "published" : "reopened",
      } satisfies EntryPhrase;
    }

    case "view_unpublished": {
      return {
        subject: `the public link “${entry.name}”`,
        verb: "revoked",
      } satisfies EntryPhrase;
    }

    default: {
      return entry satisfies never;
    }
  }
};

const describe = (entry: ActivityEntry) =>
  isBatch(entry) ? batchPhrase(entry) : describeChange(entry);

export const ActivityPanel = () => {
  const { orpc, slug } = useHost();

  const { rows } = useSuspenseQuery(
    orpc.activity.feed.queryOptions({ input: { workspace: slug } }),
  ).data;

  const objects = useObjects();
  const objectsById = new Map(objects.map((object) => [object.id, object]));

  if (rows.length === 0) {
    return (
      <p className="rounded-card border bg-fill-hover px-4 py-7 text-center text-sm text-subtle-foreground">
        Edits, new records and notes show up here.
      </p>
    );
  }

  return (
    <Tile render={<ul />} className="flex-col divide-y">
      {rows.map(({ count, entry }) => {
        const object = entry.objectId === null ? undefined : objectsById.get(entry.objectId);
        const { subject, verb } = describe(entry);
        const recordId = entry.kind === "record_deleted" ? null : entry.recordId;

        const label = (
          <>
            <span className="font-medium">{entry.actor.name}</span>{" "}
            <span className="text-muted-foreground">{verb}</span>{" "}
            <span className="font-medium">{subject}</span>
            {count > 1 && (
              <span className="text-muted-foreground">, {formatCount(count)} times</span>
            )}
          </>
        );

        return (
          <li key={entry.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-card">
              <Icon name={object?.icon} className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {object !== undefined && recordId !== null ? (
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
            <ActivityUndo entry={entry} className="shrink-0" />
            <TimeAgo value={entry.createdAt} className="shrink-0 text-xs text-muted-foreground" />
          </li>
        );
      })}
    </Tile>
  );
};
