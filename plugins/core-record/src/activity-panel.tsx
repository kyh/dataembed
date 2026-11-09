"use client";

import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Textarea } from "@repo/ui/components/textarea";
import { useAppForm } from "@repo/ui/lib/form";
import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type {
  ActivityEntry,
  ActivityKind,
  RecordActivityKind,
  RecordChange,
} from "@repo/contract/activity/activity-schema";
import { commentInput, RECORD_ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { TimeAgo, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

const KIND_ICONS: Record<RecordActivityKind, LucideIcon> = {
  comment: MessageSquareIcon,
  record_created: PlusIcon,
  record_deleted: Trash2Icon,
  record_updated: PencilIcon,
};

const isRecordKind = (kind: ActivityKind): kind is RecordActivityKind =>
  RECORD_ACTIVITY_KINDS.some((recordKind) => recordKind === kind);

/**
 * A changed value as the record's fields show it (dates in the viewer's zone once hydrated); a
 * removed field's as plain text.
 */
const ChangeValue = ({
  attribute,
  value,
}: {
  attribute: Attribute | undefined;
  value: RecordChange["after"];
}) => {
  const { fields } = useHost();
  const hydrated = useIsHydrated();
  const text = attribute ? fields.format(attribute, value, { viewer: hydrated }) : valueText(value);
  return text === "" ? <span className="italic">empty</span> : text;
};

/**
 * One changed field: before → after; for a value the field already held (`before` equal to
 * `after`, logged for its provenance), the value and "set again".
 */
const ChangeLine = ({
  attribute,
  change,
}: {
  attribute: Attribute | undefined;
  change: RecordChange;
}) => {
  const label = <span className="font-medium">{attribute?.label ?? "A removed field"}</span>;
  const noted = (note: string) => (
    <li className="flex flex-wrap items-center gap-1.5 text-xs">
      {label}
      <span className="max-w-60 truncate text-muted-foreground">
        <ChangeValue attribute={attribute} value={change.after} />
      </span>
      <span className="text-muted-foreground italic">{note}</span>
    </li>
  );
  if (getIsSameJsonValue(change.before, change.after)) {
    return noted("set again");
  }
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-xs">
      {label}
      <span className="max-w-60 truncate text-muted-foreground line-through decoration-muted-foreground/50">
        <ChangeValue attribute={attribute} value={change.before} />
      </span>
      <ArrowRightIcon className="size-3 text-muted-foreground" />
      <span className="max-w-60 truncate">
        <ChangeValue attribute={attribute} value={change.after} />
      </span>
    </li>
  );
};

/** What an entry did, after its actor's name. A record's timeline lists record entries only. */
const summaryOf = (entry: ActivityEntry, object: CrmObject): string => {
  const noun = object.labelSingular.toLowerCase();
  switch (entry.kind) {
    case "record_created": {
      return `created this ${noun}`;
    }
    case "record_deleted": {
      return `deleted this ${noun}`;
    }
    case "comment": {
      return "left a note";
    }
    case "record_updated": {
      if (entry.revertsId !== null) {
        return "undid an edit";
      }
      return entry.changes.length === 1
        ? "updated a field"
        : `updated ${entry.changes.length} fields`;
    }
    case "layer_updated":
    case "plugin_deleted":
    case "records_imported":
    case "schema_changed":
    case "view_created":
    case "view_deleted":
    case "view_updated": {
      return `changed this ${noun}`;
    }
    default: {
      return entry satisfies never;
    }
  }
};

/** Undo while the viewer may undo the entry; who undid it, once someone did. */
const EntryUndo = ({ entry }: { entry: ActivityEntry }) => {
  const { orpc, slug } = useHost();
  const undo = useMutation(orpc.activity.undo.mutationOptions());
  if (entry.revertedBy) {
    return (
      <span className="text-xs text-muted-foreground">Undone by {entry.revertedBy.actorName}</span>
    );
  }
  if (!entry.undo.undoable) {
    return null;
  }
  return (
    <Button
      variant="ghost"
      size="xs"
      className="h-auto px-1 text-muted-foreground"
      loading={undo.isPending}
      onClick={() => undo.mutate({ activityIds: [entry.id], workspace: slug })}
    >
      <Undo2Icon />
      Undo
    </Button>
  );
};

const EntryItem = ({
  attributesById,
  entry,
  object,
}: {
  attributesById: ReadonlyMap<string, Attribute>;
  entry: ActivityEntry;
  object: CrmObject;
}) => {
  const KindIcon = isRecordKind(entry.kind) ? KIND_ICONS[entry.kind] : PencilIcon;
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      <span className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-muted-foreground [&_svg]:size-3">
        <KindIcon />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="flex flex-wrap items-center gap-x-1 text-sm">
          <span className="font-medium">{entry.actor.name}</span>
          <span className="text-muted-foreground">{summaryOf(entry, object)}</span>
          <TimeAgo value={entry.createdAt} className="text-xs text-muted-foreground" />
          <EntryUndo entry={entry} />
        </p>
        {entry.kind === "comment" ? (
          <p className="mt-1.5 rounded-md border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">
            {entry.message}
          </p>
        ) : null}
        {entry.kind === "record_updated" ? (
          <ul className="mt-1.5 flex flex-col gap-1">
            {entry.changes.map((change) => (
              <ChangeLine
                key={change.attributeId}
                change={change}
                attribute={attributesById.get(change.attributeId)}
              />
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
};

const CommentBox = ({ object, recordId }: { object: CrmObject; recordId: string }) => {
  const { orpc, slug } = useHost();
  const comment = useMutation(orpc.activity.comment.mutationOptions());
  const form = useAppForm({
    defaultValues: { message: "" },
    onSubmit: ({ formApi, value }) => {
      comment.mutate(
        { message: value.message.trim(), object: object.id, recordId, workspace: slug },
        { onSuccess: () => formApi.reset() },
      );
    },
    validators: { onSubmit: commentInput.pick({ message: true }) },
  });
  const submit = () => {
    if (!comment.isPending) {
      void form.handleSubmit();
    }
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border p-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <form.Field name="message">
        {(field) => (
          <Textarea
            aria-label="Add a note"
            className="min-h-14 border-none shadow-none focus-visible:ring-0 dark:bg-transparent"
            placeholder={`Add a note about this ${object.labelSingular.toLowerCase()}…`}
            name={field.name}
            value={field.state.value}
            maxLength={10_000}
            onBlur={field.handleBlur}
            onChange={(event) => field.handleChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                submit();
              }
            }}
          />
        )}
      </form.Field>
      <div className="flex items-center justify-between">
        <span className="px-1 text-xs text-muted-foreground">⌘ Enter to post</span>
        <form.Subscribe selector={(state) => state.values.message.trim() !== ""}>
          {(written) => (
            <Button type="submit" size="sm" disabled={!written} loading={comment.isPending}>
              Post note
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};

/**
 * A record's timeline (`activity.list` of the record) — creation, edits with before → after, notes,
 * each edit with its Undo or who undid it — and a note box.
 */
export const ActivityPanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { attributes, object, recordId } = context;
  const { orpc, slug } = useHost();
  const events = useQuery(
    orpc.activity.list.queryOptions({
      input: { limit: 100, object: object.id, recordId, workspace: slug },
    }),
  );
  const attributesById = new Map(attributes.map((attribute) => [attribute.id, attribute]));

  return (
    <div className="flex flex-col gap-4">
      <CommentBox object={object} recordId={recordId} />
      {events.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-5 w-48 max-w-full" />
        </div>
      ) : null}
      {events.isError ? <p className="text-sm text-destructive">{events.error.message}</p> : null}
      {events.data ? (
        <ol className="relative before:absolute before:top-3 before:bottom-3 before:left-3 before:w-px before:bg-border">
          {events.data.entries.map((entry) => (
            <EntryItem
              key={entry.id}
              entry={entry}
              object={object}
              attributesById={attributesById}
            />
          ))}
        </ol>
      ) : null}
      {events.data?.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity yet.</p>
      ) : null}
    </div>
  );
};
