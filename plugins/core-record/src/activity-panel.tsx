"use client";

import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useAppForm } from "@repo/ui/lib/form";

import type {
  ActivityEntry,
  ActivityKind,
  ActivityPage,
  RecordActivityKind,
  RecordChange,
} from "@repo/contract/activity/activity-schema";
import {
  ACTIVITY_VALUES_KEPT_DAYS,
  commentInput,
  RECORD_ACTIVITY_KINDS,
} from "@repo/contract/activity/activity-schema";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { sameJson, valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { ActivityUndo, ReadFallback, TimeAgo, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import type { PagedRead } from "@repo/plugin-sdk/read-state";
import { nextPageOf, readStateOf } from "@repo/plugin-sdk/read-state";

import type { ShownProvenance } from "./provenance";
import { provenanceShown } from "./provenance";

const KIND_ICONS: Record<RecordActivityKind, LucideIcon> = {
  comment: MessageSquareIcon,
  record_created: PlusIcon,
  record_deleted: Trash2Icon,
  record_updated: PencilIcon,
};

const isRecordKind = (kind: ActivityKind): kind is RecordActivityKind =>
  RECORD_ACTIVITY_KINDS.some((recordKind) => recordKind === kind);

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

const NOTE_CLASS = "whitespace-pre-wrap wrap-break-word";

/**
 * Where a written value came from, under its change: the model, why (the reasoning, then the
 * evidence for it) and the pages used. Long text starts as a couple of lines.
 */
const ChangeProvenance = ({ provenance }: { provenance: ShownProvenance }) => {
  const [expanded, setExpanded] = useState(false);
  const { evidence, long, model, reasoning, sources } = provenance;
  const noteClass = long && !expanded ? `${NOTE_CLASS} line-clamp-2` : NOTE_CLASS;
  return (
    <div className="flex flex-col items-start gap-1 border-l pl-2 text-muted-foreground">
      {model === null ? null : (
        <p className="flex max-w-full items-center gap-1">
          <SparklesIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="sr-only">Model</span>
          <span className="truncate">{model}</span>
        </p>
      )}
      {reasoning === null ? null : <p className={noteClass}>{reasoning}</p>}
      {evidence === null ? null : <p className={`${noteClass} italic`}>{evidence}</p>}
      {long ? (
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
        </Button>
      ) : null}
      {sources.length === 0 ? null : (
        <ul aria-label="Sources" className="flex max-w-full flex-wrap gap-x-2 gap-y-0.5">
          {sources.map(({ href, label }, index) => (
            // By place: the list is as stored, and two sources may share an address.
            <li key={index} className="max-w-60 truncate">
              {href === null ? (
                label
              ) : (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  title={href}
                  className="underline underline-offset-2 outline-none hover:text-foreground focus-visible:text-foreground"
                >
                  {label}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// `before` equal to `after` is a value the field already held, logged for its provenance.
const ChangeLine = ({
  attribute,
  change,
}: {
  attribute: Attribute | undefined;
  change: RecordChange;
}) => {
  const provenance = change.provenance ? provenanceShown(change.provenance) : null;
  return (
    <li className="flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{attribute?.label ?? "A removed field"}</span>
        {sameJson(change.before, change.after) ? (
          <>
            <span className="max-w-60 truncate text-muted-foreground">
              <ChangeValue attribute={attribute} value={change.after} />
            </span>
            <span className="text-muted-foreground italic">set again</span>
          </>
        ) : (
          <>
            <span className="max-w-60 truncate text-muted-foreground line-through decoration-muted-foreground/50">
              <ChangeValue attribute={attribute} value={change.before} />
            </span>
            <ArrowRightIcon className="size-3 text-muted-foreground" />
            <span className="max-w-60 truncate">
              <ChangeValue attribute={attribute} value={change.after} />
            </span>
          </>
        )}
      </div>
      {provenance === null ? null : <ChangeProvenance provenance={provenance} />}
    </li>
  );
};

/** A record's timeline lists record entries only. */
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
    case "attribute_updated":
    case "layer_updated":
    case "object_updated":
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

const UpdateLines = ({
  attributesById,
  entry,
}: {
  attributesById: ReadonlyMap<string, Attribute>;
  entry: Extract<ActivityEntry, { kind: "record_updated" }>;
}) => {
  if (entry.cleared === true) {
    const labels = entry.changes.map(
      ({ attributeId }) => attributesById.get(attributeId)?.label ?? "A removed field",
    );
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        {`${labels.join(", ")}: values cleared after ${ACTIVITY_VALUES_KEPT_DAYS} days`}
      </p>
    );
  }
  return (
    <ul className="mt-1.5 flex flex-col gap-1">
      {entry.changes.map((change) => (
        <ChangeLine
          key={change.attributeId}
          change={change}
          attribute={attributesById.get(change.attributeId)}
        />
      ))}
    </ul>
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
          <ActivityUndo entry={entry} className="h-auto px-1" />
        </p>
        {entry.kind === "comment" ? (
          <p className="mt-1.5 rounded-md border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">
            {entry.message}
          </p>
        ) : null}
        {entry.kind === "record_updated" ? (
          <UpdateLines attributesById={attributesById} entry={entry} />
        ) : null}
      </div>
    </li>
  );
};

const CommentBox = ({ object, recordId }: { object: CrmObject; recordId: string }) => {
  const { orpc, slug } = useHost();
  const comment = useMutation(orpc.activity.comment.mutationOptions());
  const postHint = useHotkeyLabel("Mod+Enter");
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
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!comment.isPending) {
          void form.handleSubmit();
        }
      }}
    >
      <form.AppField name="message">
        {(field) => (
          <field.TextareaField
            label="Add a note"
            labelClassName="sr-only"
            textareaClassName="min-h-14 border-none shadow-none focus-visible:ring-0 dark:bg-transparent"
            placeholder={`Add a note about this ${object.labelSingular.toLowerCase()}…`}
            maxLength={10_000}
            submitOnModEnter
          />
        )}
      </form.AppField>
      <div className="flex items-center justify-between">
        <span className="px-1 text-xs text-muted-foreground">{postHint} to post</span>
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

const LoadMore = ({ list }: { list: PagedRead }) => {
  const more = nextPageOf(list);
  switch (more.kind) {
    case "none": {
      return null;
    }
    case "failed": {
      return <ReadFallback read={more.read} />;
    }
    case "loading":
    case "available": {
      return (
        <Button
          variant="ghost"
          size="xs"
          loading={more.kind === "loading"}
          onClick={more.kind === "available" ? more.load : undefined}
        >
          Load more
        </Button>
      );
    }
    default: {
      return more satisfies never;
    }
  }
};

const PAGE_SIZE = 50;

/** Newest first, a page at a time: Load more reads the next older page. */
const Timeline = ({
  attributesById,
  object,
  recordId,
}: {
  attributesById: ReadonlyMap<string, Attribute>;
  object: CrmObject;
  recordId: string;
}) => {
  const { orpc, slug } = useHost();
  const query = useInfiniteQuery(
    orpc.activity.list.infiniteOptions({
      getNextPageParam: (last: ActivityPage) => last.nextCursor ?? undefined,
      initialPageParam: undefined,
      input: (cursor: string | undefined) => ({
        cursor,
        limit: PAGE_SIZE,
        object: object.id,
        recordId,
        workspace: slug,
      }),
    }),
  );
  const events = readStateOf(query);
  if (events.kind !== "ready") {
    return (
      <ReadFallback
        read={events}
        loading={
          <div className="flex flex-col gap-3">
            <Skeleton className="h-5 w-64 max-w-full" />
            <Skeleton className="h-5 w-48 max-w-full" />
          </div>
        }
      />
    );
  }
  const entries = events.data.pages.flatMap((page) => page.entries);
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <ol className="relative w-full before:absolute before:top-3 before:bottom-3 before:left-3 before:w-px before:bg-border">
        {entries.map((entry) => (
          <EntryItem key={entry.id} entry={entry} object={object} attributesById={attributesById} />
        ))}
      </ol>
      <LoadMore list={query} />
    </div>
  );
};

export const ActivityPanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { attributes, object, recordId } = context;
  const attributesById = new Map(attributes.map((attribute) => [attribute.id, attribute]));

  return (
    <div className="flex flex-col gap-4">
      <CommentBox object={object} recordId={recordId} />
      <Timeline attributesById={attributesById} object={object} recordId={recordId} />
    </div>
  );
};
