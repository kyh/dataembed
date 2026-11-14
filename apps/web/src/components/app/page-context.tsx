"use client";

import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import type { PageContext } from "@repo/plugin-sdk/app";
import { NO_PAGE, PageContextValue } from "@repo/plugin-sdk/app";

// Pages publish with `useSetPageContext`; plugin UI reads it with the SDK's `usePageContext`.

const PageContextSetter = createContext<Dispatch<SetStateAction<PageContext>> | null>(null);

export const PageContextProvider = ({ children }: { children: ReactNode }) => {
  const [context, setContext] = useState<PageContext>(NO_PAGE);
  return (
    <PageContextSetter value={setContext}>
      <PageContextValue value={context}>{children}</PageContextValue>
    </PageContextSetter>
  );
};

/**
 * Publishes the page whole. On leaving it clears only its own publish, so a page unmounting after
 * the next one published never erases it.
 */
export const useSetPageContext = (context: PageContext) => {
  const setContext = use(PageContextSetter);
  // Pages rebuild their context every render: republish only when its content changes.
  const key = JSON.stringify(context);
  const latest = useEffectEvent(() => context);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the page's context up into the provider's state, where plugin UI outside the page reads it, and takes it back as the page leaves; a page can't set the provider's state while it renders
  useEffect(() => {
    if (setContext === null) {
      return;
    }
    setContext(latest());
    return () => setContext((current) => (JSON.stringify(current) === key ? NO_PAGE : current));
  }, [key, setContext]);
};
