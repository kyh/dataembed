"use client";

import { Suspense, useCallback, useReducer, useRef } from "react";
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

import { failureOf } from "@repo/contract/failure";
import { recordTitle } from "@repo/contract/record/record-title";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import type { RecordSlotContext } from "@repo/plugin-sdk/contributions/panels";
import { readFailureOf } from "@repo/plugin-sdk/read-state";
import { ReadFallback } from "@/components/app/read-fallback";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { LayoutEditorProvider, useLayoutEditor } from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot } from "@/components/layout/slot";
import { orpc } from "@/orpc/client";

import type { PeekAction, PeekedRecord, PeekState } from "./record-peek-stack";
import { closedPeek, peekReducer } from "./record-peek-stack";
import { RecordTitleCard } from "./record-title-card";
import { useRecordEditor } from "./use-record-editor";
import { RecordPeekContext, useRecordPeek } from "./use-record-peek";

type PeekDispatch = ActionDispatch<[action: PeekAction]>;

/** A click that asks for the link's own behaviour: a new tab or window, or a download. */
const opensNatively = (event: MouseEvent) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/** A plain click peeks; ⌘, Ctrl, Shift, Alt or middle click still does what a link does. */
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
  object: string;
  recordId: string;
}) => {
  const workspace = useWorkspaceSlug();
  const peek = useRecordPeek();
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

/** From the object's cached reads; null till then. */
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
  <ReadFallback className="p-4" read={readFailureOf(failureOf(error), resetErrorBoundary)} />
);

const PeekedRecordView = ({ dispatch, entry }: { dispatch: PeekDispatch; entry: PeekedRecord }) => {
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
  if (record.kind === "loading") {
    return <PeekSkeleton />;
  }
  if (record.kind !== "ready") {
    return <ReadFallback className="p-4" read={record} />;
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
        {object.writeAccess.delete.allowed ? (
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
          onNavigate={() => dispatch({ kind: "close" })}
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

const RecordPeekSheet = ({ dispatch, peek }: { dispatch: PeekDispatch; peek: PeekState }) => {
  const { reset } = useQueryErrorResetBoundary();
  const popup = useRef<HTMLDivElement>(null);
  // A stack change unmounts the link or button that made it. Focus moves to the sheet first:
  // Base UI would restore it a frame later, over whatever the person focused since.
  const restack = useCallback(
    (action: PeekAction) => {
      popup.current?.focus();
      dispatch(action);
    },
    [dispatch],
  );
  const fromPeek = useCallback(
    (record: PeekedRecord) => restack({ from: "peek", kind: "open", record }),
    [restack],
  );
  return (
    <Sheet
      open={peek.kind === "open"}
      onOpenChange={(next, details) => {
        if (!next) {
          if (details.reason === "escape-key") {
            restack({ kind: "back" });
          } else {
            dispatch({ kind: "close" });
          }
        }
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          dispatch({ kind: "exited" });
        }
      }}
    >
      <SheetContent
        ref={popup}
        side="right"
        className="w-full gap-3 p-0 pt-4 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        {peek.kind === "closed" ? null : (
          <>
            {peek.trail.length > 0 ? (
              <nav
                aria-label="Peeked records"
                className="flex min-w-0 items-center gap-1 pr-14 pl-2 text-sm"
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Back"
                  onClick={() => restack({ kind: "back" })}
                >
                  <ArrowLeftIcon />
                </Button>
                {peek.trail.map((entry) => (
                  <PeekCrumb
                    key={`${entry.object}/${entry.recordId}`}
                    entry={entry}
                    onSelect={() => fromPeek(entry)}
                  />
                ))}
              </nav>
            ) : null}
            <RecordPeekContext value={fromPeek}>
              <ErrorBoundary
                resetKeys={[peek.top.object, peek.top.recordId]}
                onReset={reset}
                FallbackComponent={PeekFailed}
              >
                <Suspense fallback={<PeekSkeleton />}>
                  <PeekedRecordView
                    key={`${peek.top.object}/${peek.top.recordId}`}
                    dispatch={restack}
                    entry={peek.top}
                  />
                </Suspense>
              </ErrorBoundary>
            </RecordPeekContext>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
};

/** Links inside the sheet stack the records they open; another page closes the peek. */
export const RecordPeekProvider = ({ children }: { children: ReactNode }) => {
  const pathname = usePathname();
  const [peek, dispatch] = useReducer(peekReducer, pathname, closedPeek);
  // While rendering, not in an effect: the new page never paints under the last page's peek.
  if (peek.at !== pathname) {
    dispatch({ at: pathname, kind: "navigated" });
  }
  const fromPage = useCallback(
    (record: PeekedRecord) => dispatch({ from: "page", kind: "open", record }),
    [],
  );
  return (
    <RecordPeekContext value={fromPage}>
      {children}
      <RecordPeekSheet dispatch={dispatch} peek={peek} />
    </RecordPeekContext>
  );
};
