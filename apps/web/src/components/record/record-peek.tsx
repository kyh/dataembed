"use client";

import { createContext, Suspense, use, useMemo, useReducer, useState } from "react";
import type { ActionDispatch, MouseEvent, ReactNode } from "react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";
import { ErrorBoundary } from "react-error-boundary";
import type { FallbackProps } from "react-error-boundary";
import { ArrowLeftIcon, ChevronRightIcon, Maximize2Icon, Trash2Icon } from "lucide-react";
import { useQuery, useQueryErrorResetBoundary, useSuspenseQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { Skeleton } from "@repo/ui/components/skeleton";

import { recordTitle } from "@repo/contract/record/record-title";
import { recordHref } from "@repo/contract/record/record-schema";
import type { RecordSlotContext } from "@repo/plugin-sdk/contributions/panels";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { LayoutEditorProvider, useLayoutEditor } from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot } from "@/components/layout/slot";
import { orpc } from "@/orpc/client";

import type { PeekAction, PeekedRecord, PeekStack } from "./record-peek-stack";
import { peekStackReducer } from "./record-peek-stack";
import { RecordTitleCard } from "./record-title-card";
import { useRecordEditor } from "./use-record-editor";

type PeekDispatch = ActionDispatch<[action: PeekAction]>;

/** Opens a record in the peek: from the page it starts over, from inside the sheet it pushes. */
const RecordPeekContext = createContext<((record: PeekedRecord) => void) | null>(null);

/** A click that asks for the link's own behaviour: a new tab or window, or a download. */
const opensNatively = (event: MouseEvent) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * A link to a record's page that, on a plain click inside the peek's provider, peeks at the record
 * instead: ⌘, Ctrl, Shift, Alt or middle click still does what a link does.
 */
export const RecordPeekLink = ({
  "aria-label": ariaLabel,
  children,
  className,
  object,
  recordId,
}: {
  "aria-label"?: string;
  children: ReactNode;
  className?: string;
  /** The record's object by slug. */
  object: string;
  recordId: string;
}) => {
  const workspace = useWorkspaceSlug();
  const peek = use(RecordPeekContext);
  return (
    <NextLink
      href={recordHref(workspace, object, recordId)}
      aria-label={ariaLabel}
      className={className}
      onClick={(event) => {
        if (peek && !opensNatively(event)) {
          event.preventDefault();
          peek({ object, recordId });
        }
      }}
    >
      {children}
    </NextLink>
  );
};

/** A record's title as its object's reads have it (cached while it was peeked); null till then. */
const usePeekedTitle = ({ object, recordId }: PeekedRecord) => {
  const workspace = useWorkspaceSlug();
  const described = useQuery(orpc.objects.get.queryOptions({ input: { object, workspace } }));
  const record = useQuery(
    orpc.records.get.queryOptions({
      enabled: described.data !== undefined,
      input: { object: described.data?.object.id ?? object, recordId, workspace },
    }),
  );
  if (!described.data || !record.data) {
    return null;
  }
  const { attributes, object: crmObject } = described.data;
  return recordTitle(crmObject, attributes, record.data.record.values, formatFieldValue);
};

const PeekCrumb = ({ entry, onSelect }: { entry: PeekedRecord; onSelect: () => void }) => {
  const title = usePeekedTitle(entry);
  return (
    <span className="flex min-w-0 shrink items-center gap-1">
      <button
        type="button"
        onClick={onSelect}
        className="max-w-32 truncate text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
      >
        {title ?? entry.recordId}
      </button>
      <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </span>
  );
};

const PeekSkeleton = () => (
  <div className="flex flex-col gap-3 p-4">
    <Skeleton className="h-10 w-56" />
    <Skeleton className="h-8 w-full" />
    <Skeleton className="h-8 w-full" />
    <Skeleton className="h-8 w-full" />
  </div>
);

const PeekFailed = ({ error, resetErrorBoundary }: FallbackProps) => (
  <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground">
    <p>{error instanceof Error ? error.message : "This record couldn't load."}</p>
    <Button variant="outline" size="sm" onClick={resetErrorBoundary}>
      Retry
    </Button>
  </div>
);

/** The record on top of the stack: its title, then its `record.aside` sections as its page lays them out. */
const PeekedRecordView = ({
  dispatch,
  entry,
  onClose,
}: {
  dispatch: PeekDispatch;
  entry: PeekedRecord;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: entry.object, workspace } }),
  );
  const { attributes, object } = data;
  // Never in edit mode: the page customizes its layout, the peek only shows it.
  const editor = useLayoutEditor(
    { object: entry.object, surface: "record" },
    panelOptionsParser(attributes),
  );
  const { confirmDelete, deleting, record, referenceLabels, save } = useRecordEditor({
    object,
    onDeleted: () => dispatch({ kind: "back" }),
    recordId: entry.recordId,
  });
  if (record.data === undefined) {
    return record.isError ? (
      <p className="p-4 text-sm text-muted-foreground">{record.error.message}</p>
    ) : (
      <PeekSkeleton />
    );
  }
  const title = recordTitle(object, attributes, record.data.record.values, formatFieldValue);
  const context: RecordSlotContext = {
    attributes,
    object,
    record: record.data.record,
    recordId: entry.recordId,
    referenceLabels,
    save,
  };
  return (
    <LayoutEditorProvider editor={editor}>
      <SheetTitle className="sr-only">{title}</SheetTitle>
      <div className="flex shrink-0 items-center justify-end gap-1 pr-14 pl-4">
        {object.canDelete ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${object.labelSingular.toLowerCase()}`}
            onClick={confirmDelete}
            loading={deleting}
          >
            <Trash2Icon />
          </Button>
        ) : null}
        <NextLink
          href={recordHref(workspace, object.slug, entry.recordId)}
          onNavigate={onClose}
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          <Maximize2Icon />
          Open page
        </NextLink>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <RecordTitleCard object={object} title={title} />
        <Slot slot="record.aside" context={context} />
      </div>
    </LayoutEditorProvider>
  );
};

const RecordPeekSheet = ({
  dispatch,
  open,
  stack,
}: {
  dispatch: PeekDispatch;
  open: boolean;
  stack: PeekStack;
}) => {
  const top = stack.at(-1);
  const { reset } = useQueryErrorResetBoundary();
  const fromPeek = useMemo(
    () => (record: PeekedRecord) => dispatch({ from: "peek", kind: "open", record }),
    [dispatch],
  );
  const close = () => dispatch({ kind: "close" });
  return (
    <Sheet
      open={open}
      onOpenChange={(next, details) => {
        if (!next) {
          dispatch(details.reason === "escape-key" ? { kind: "back" } : { kind: "close" });
        }
      }}
    >
      <SheetContent
        side="right"
        className="w-full gap-3 p-0 pt-4 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        {stack.length > 1 ? (
          <nav
            aria-label="Peeked records"
            className="flex min-w-0 items-center gap-1 pr-14 pl-2 text-sm"
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Back"
              onClick={() => dispatch({ kind: "back" })}
            >
              <ArrowLeftIcon />
            </Button>
            {stack.slice(0, -1).map((entry, index) => (
              <PeekCrumb
                key={`${entry.object}/${entry.recordId}`}
                entry={entry}
                onSelect={() => dispatch({ index, kind: "to" })}
              />
            ))}
          </nav>
        ) : null}
        {top ? (
          <RecordPeekContext value={fromPeek}>
            <ErrorBoundary
              resetKeys={[top.object, top.recordId]}
              onReset={reset}
              FallbackComponent={PeekFailed}
            >
              <Suspense fallback={<PeekSkeleton />}>
                <PeekedRecordView
                  key={`${top.object}/${top.recordId}`}
                  dispatch={dispatch}
                  entry={top}
                  onClose={close}
                />
              </Suspense>
            </ErrorBoundary>
          </RecordPeekContext>
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

/**
 * The peek: a plain click on a link to a record (`RecordPeekLink`) opens the record in a sheet over
 * the page instead of leaving it, and links inside the sheet stack the records they open (back,
 * breadcrumb, Escape pops). Going to another page leaves the peek behind.
 */
export const RecordPeekProvider = ({ children }: { children: ReactNode }) => {
  const pathname = usePathname();
  const [stack, dispatch] = useReducer(peekStackReducer, []);
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const fromPage = useMemo(
    () => (record: PeekedRecord) => {
      setOpenedAt(pathname);
      dispatch({ from: "page", kind: "open", record });
    },
    [pathname],
  );
  return (
    <RecordPeekContext value={fromPage}>
      {children}
      <RecordPeekSheet
        dispatch={dispatch}
        open={stack.length > 0 && openedAt === pathname}
        stack={stack}
      />
    </RecordPeekContext>
  );
};
