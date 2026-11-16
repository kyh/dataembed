"use client";

import { createContext, use, useEffect, useEffectEvent, useId, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import type { PageContext } from "@repo/plugin-sdk/app";
import { NO_PAGE, PageContextValue } from "@repo/plugin-sdk/app";

// Pages publish with `useSetPageContext`; plugin UI reads it with the SDK's `usePageContext`.

interface Published {
  context: PageContext;
  id: string;
  /** The context as JSON, so an equal republish changes nothing. */
  key: string;
}

const NONE: readonly Published[] = [];

const PageContextSetter = createContext<Dispatch<SetStateAction<readonly Published[]>> | null>(
  null,
);

export const PageContextProvider = ({ children }: { children: ReactNode }) => {
  const [published, setPublished] = useState(NONE);
  return (
    <PageContextSetter value={setPublished}>
      <PageContextValue value={published.at(-1)?.context ?? NO_PAGE}>{children}</PageContextValue>
    </PageContextSetter>
  );
};

/**
 * Publishes the page whole. The latest mounted publish shows: the record peek's over the page it
 * opened on, which shows again once the peek leaves. A republish keeps its place.
 */
export const useSetPageContext = (context: PageContext) => {
  const setPublished = use(PageContextSetter);
  const id = useId();
  // Pages rebuild their context every render: republish only when its content changes.
  const key = JSON.stringify(context);
  const latest = useEffectEvent(() => context);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the page's context up into the provider's state, where plugin UI outside the page reads it, and takes it back as the page leaves; a page can't set the provider's state while it renders
  useEffect(() => {
    if (setPublished === null) {
      return;
    }
    return () => setPublished((all) => all.filter((entry) => entry.id !== id));
  }, [id, setPublished]);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the same mirror: republishes in place as the content changes, so the entry keeps its place over the page or under a peek
  useEffect(() => {
    if (setPublished === null) {
      return;
    }
    const entry = { context: latest(), id, key };
    setPublished((all) => {
      const at = all.findIndex((published) => published.id === id);
      if (at === -1) {
        return [...all, entry];
      }
      return all[at]?.key === key ? all : all.with(at, entry);
    });
  }, [id, key, setPublished]);
};
