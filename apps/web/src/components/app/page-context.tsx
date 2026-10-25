"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

/**
 * What the viewer is looking at, for the copilot: the object and view of a records grid (and the
 * rows selected in it), or the record of a record page. Pages publish it with
 * `useSetPageContext`; the copilot panel reads it with `usePageContext`.
 */
export interface PageContext {
  objectId: string | null;
  objectSlug: string | null;
  recordId: string | null;
  selectedRecordIds: string[];
  viewId: string | null;
}

export const EMPTY_PAGE_CONTEXT: PageContext = {
  objectId: null,
  objectSlug: null,
  recordId: null,
  selectedRecordIds: [],
  viewId: null,
};

type SetPageContext = (update: (previous: PageContext) => PageContext) => void;

const PageContextValue = createContext<PageContext>(EMPTY_PAGE_CONTEXT);
const PageContextSetter = createContext<SetPageContext | null>(null);

export const PageContextProvider = ({ children }: { children: ReactNode }) => {
  const [context, setContext] = useState<PageContext>(EMPTY_PAGE_CONTEXT);
  return (
    <PageContextSetter value={setContext}>
      <PageContextValue value={context}>{children}</PageContextValue>
    </PageContextSetter>
  );
};

/** The current page context (empty outside a page that publishes one). */
export const usePageContext = (): PageContext => useContext(PageContextValue);

// Record ids never contain NUL, so it can join them into one comparable dependency.
const ID_SEPARATOR = "\u0000";

/**
 * Publishes part of the page context while the calling component is mounted. Fields left
 * `undefined` are not touched, so a grid and its selection bar can each publish their own part;
 * on unmount (or when a field changes) the fields this call set are reset.
 */
export const useSetPageContext = (patch: Partial<PageContext>) => {
  const setContext = useContext(PageContextSetter);
  const { objectId, objectSlug, recordId, selectedRecordIds, viewId } = patch;
  const selectedKey = selectedRecordIds?.join(ID_SEPARATOR);

  // What this call publishes, and what it puts back when it stops publishing.
  const { cleared, owned } = useMemo(() => {
    const set: Partial<PageContext> = {};
    const reset: Partial<PageContext> = {};
    if (objectId !== undefined) {
      set.objectId = objectId;
      reset.objectId = null;
    }
    if (objectSlug !== undefined) {
      set.objectSlug = objectSlug;
      reset.objectSlug = null;
    }
    if (recordId !== undefined) {
      set.recordId = recordId;
      reset.recordId = null;
    }
    if (viewId !== undefined) {
      set.viewId = viewId;
      reset.viewId = null;
    }
    if (selectedKey !== undefined) {
      set.selectedRecordIds = selectedKey === "" ? [] : selectedKey.split(ID_SEPARATOR);
      reset.selectedRecordIds = [];
    }
    return { cleared: reset, owned: set };
  }, [objectId, objectSlug, recordId, selectedKey, viewId]);

  useEffect(() => {
    if (!setContext) {
      return;
    }
    setContext((previous) => ({ ...previous, ...owned }));
    return () => setContext((previous) => ({ ...previous, ...cleared }));
  }, [cleared, owned, setContext]);
};
