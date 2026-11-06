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
import { useMutation, useQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Textarea } from "@repo/ui/components/textarea";
import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  RecordChange,
  RecordEvent,
  RecordEventKind,
} from "@repo/contract/record/record-schema";
import { TimeAgo, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

const KIND_ICONS: Record<RecordEventKind, LucideIcon> = {
  comment: MessageSquareIcon,
  created: PlusIcon,
  deleted: Trash2Icon,
  enriched: SparklesIcon,
  updated: PencilIcon,
};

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
 * One changed field: before → after; for a value a later edit replaced before it was recorded
 * (`superseded`: the record never showed it), the value and that note; for a value the field
 * already held (`before` equal to `after`), the value and "set again".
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
  if (change.superseded === true) {
    return noted("replaced by a later edit");
  }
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

const summaryOf = (event: RecordEvent, object: CrmObject, fieldCount: number): string => {
  const noun = object.labelSingular.toLowerCase();
  switch (event.kind) {
    case "created": {
      return `created this ${noun}`;
    }
    case "deleted": {
      return `deleted this ${noun}`;
    }
    case "comment": {
      return "left a note";
    }
    case "enriched": {
      return fieldCount === 1 ? "filled a field" : `filled ${fieldCount} fields`;
    }
    default: {
      return fieldCount === 1 ? "updated a field" : `updated ${fieldCount} fields`;
    }
  }
};

const EventItem = ({
  attributesById,
  event,
  object,
}: {
  attributesById: ReadonlyMap<string, Attribute>;
  event: RecordEvent;
  object: CrmObject;
}) => {
  const KindIcon = KIND_ICONS[event.kind];
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      <span className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-muted-foreground [&_svg]:size-3">
        <KindIcon />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-sm">
          <span className="font-medium">{event.actor.name}</span>{" "}
          <span className="text-muted-foreground">
            {summaryOf(event, object, event.changes.length)}
          </span>{" "}
          <TimeAgo value={event.createdAt} className="text-xs text-muted-foreground" />
        </p>
        {event.message ? (
          <p className="mt-1.5 rounded-md border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">
            {event.message}
          </p>
        ) : null}
        {event.kind === "updated" || event.kind === "enriched" ? (
          <ul className="mt-1.5 flex flex-col gap-1">
            {event.changes.map((change) => (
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
  const { orpc } = useHost();
  const [message, setMessage] = useState("");
  const comment = useMutation(
    orpc.records.comment.mutationOptions({
      onSuccess: () => {
        setMessage("");
      },
    }),
  );
  const submit = () => {
    const trimmed = message.trim();
    if (trimmed !== "" && !comment.isPending) {
      comment.mutate({ message: trimmed, object: object.id, recordId });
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
      <Textarea
        aria-label="Add a note"
        className="min-h-14 border-none shadow-none focus-visible:ring-0 dark:bg-transparent"
        placeholder={`Add a note about this ${object.labelSingular.toLowerCase()}…`}
        value={message}
        maxLength={10_000}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center justify-between">
        <span className="px-1 text-xs text-muted-foreground">⌘ Enter to post</span>
        <Button
          type="submit"
          size="sm"
          disabled={message.trim() === ""}
          loading={comment.isPending}
        >
          Post note
        </Button>
      </div>
    </form>
  );
};

/** A record's timeline — creation, edits with before → after, enrichments, notes — and a note box. */
export const ActivityPanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { attributes, object, recordId } = context;
  const { orpc } = useHost();
  const events = useQuery(
    orpc.records.events.queryOptions({ input: { limit: 100, object: object.id, recordId } }),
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
          {events.data.events.map((event) => (
            <EventItem
              key={event.id}
              event={event}
              object={object}
              attributesById={attributesById}
            />
          ))}
        </ol>
      ) : null}
      {events.data?.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity yet.</p>
      ) : null}
    </div>
  );
};
