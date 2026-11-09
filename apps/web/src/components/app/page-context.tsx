"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { PageContext } from "@repo/plugin-sdk/app";
import { EMPTY_PAGE_CONTEXT, PageContextValue } from "@repo/plugin-sdk/app";

// Pages publish with `useSetPageContext`; plugin UI reads it with the SDK's `usePageContext`.

type SetPageContext = (update: (previous: PageContext) => PageContext) => void;

const PageContextSetter = createContext<SetPageContext | null>(null);

export const PageContextProvider = ({ children }: { children: ReactNode }) => {
  const [context, setContext] = useState<PageContext>(EMPTY_PAGE_CONTEXT);
  return (
    <PageContextSetter value={setContext}>
      <PageContextValue value={context}>{children}</PageContextValue>
    </PageContextSetter>
  );
};

// Record and section ids never contain NUL, so it can join them into one comparable dependency.
const ID_SEPARATOR = "\u0000";

export const joinIds = (ids?: readonly string[]) => ids?.join(ID_SEPARATOR);
export const splitIds = (joined: string): string[] =>
  joined === "" ? [] : joined.split(ID_SEPARATOR);

const ownedParts = (patch: {
  objectId?: string | null;
  objectSlug?: string | null;
  page?: PageContext["page"];
  recordId?: string | null;
  sectionsKey?: string;
  selectedKey?: string;
  viewId?: string | null;
}) => {
  const set: Partial<PageContext> = {};
  const reset: Partial<PageContext> = {};
  if (patch.objectId !== undefined) {
    set.objectId = patch.objectId;
    reset.objectId = null;
  }
  if (patch.objectSlug !== undefined) {
    set.objectSlug = patch.objectSlug;
    reset.objectSlug = null;
  }
  if (patch.page !== undefined) {
    set.page = patch.page;
    reset.page = null;
  }
  if (patch.recordId !== undefined) {
    set.recordId = patch.recordId;
    reset.recordId = null;
  }
  if (patch.viewId !== undefined) {
    set.viewId = patch.viewId;
    reset.viewId = null;
  }
  if (patch.sectionsKey !== undefined) {
    set.sections = splitIds(patch.sectionsKey);
    reset.sections = [];
  }
  if (patch.selectedKey !== undefined) {
    set.selectedRecordIds = splitIds(patch.selectedKey);
    reset.selectedRecordIds = [];
  }
  return { cleared: reset, owned: set };
};

/**
 * `undefined` fields are left alone, so a grid and its selection bar each publish their own part;
 * on unmount (or a change) the fields this call set are reset.
 */
export const useSetPageContext = (patch: Partial<PageContext>) => {
  const setContext = useContext(PageContextSetter);
  const { objectId, objectSlug, page, recordId, viewId } = patch;
  const sectionsKey = joinIds(patch.sections);
  const selectedKey = joinIds(patch.selectedRecordIds);

  const { cleared, owned } = useMemo(
    () => ownedParts({ objectId, objectSlug, page, recordId, sectionsKey, selectedKey, viewId }),
    [objectId, objectSlug, page, recordId, sectionsKey, selectedKey, viewId],
  );

  useEffect(() => {
    if (!setContext) {
      return;
    }
    setContext((previous) => ({ ...previous, ...owned }));
    return () => setContext((previous) => ({ ...previous, ...cleared }));
  }, [cleared, owned, setContext]);
};
