"use client";

import type { PageContext } from "@repo/plugin-sdk/app";
import { NO_PAGE, PageContextValue } from "@repo/plugin-sdk/app";
import { noop } from "@tanstack/react-query";
import { createContext, use, useEffect, useEffectEvent, useId, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

interface Published {
  context: PageContext;
  id: string;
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
 * Publishes the page whole. The latest mounted publish shows: the record sheet's over the page it
 * opened on, which shows again once the sheet leaves. A republish keeps its place.
 */
export const useSetPageContext = (context: PageContext) => {
  const setPublished = use(PageContextSetter);
  const id = useId();
  const key = JSON.stringify(context);
  const latest = useEffectEvent(() => context);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the page's context up into the provider's state, where plugin UI outside the page reads it, and takes it back as the page leaves; a page can't set the provider's state while it renders
  useEffect(() => {
    if (setPublished === null) {
      return noop;
    }

    return () => {
      setPublished((all) => all.filter((entry) => entry.id !== id));
    };
  }, [id, setPublished]);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the same mirror: republishes in place as the content changes, so the entry keeps its place over the page or under a record sheet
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
