"use client";

import { useLayoutEffect } from "react";

import { forgetTabWorkspace, rememberTabWorkspace } from "./react";

/**
 * Tells the RPC link which workspace the server rendered this page for (`rememberTabWorkspace`).
 * `HydrateClient` renders it with every page: a client navigation re-renders the page but keeps
 * the layout. The id comes from the server render, not the query cache, which takes a new answer
 * only after the page's queries have gone out; and a layout effect runs before those start (in
 * passive effects), so a tab that turns out stale reloads instead of sending them.
 */
export const TabWorkspace = ({ id }: { id: string }) => {
  useLayoutEffect(() => {
    rememberTabWorkspace(id);
  }, [id]);
  return null;
};

/**
 * Mounted by the app layout, which stays mounted from one app page to the next: once a client
 * navigation leaves the app (for the docs, which share only the root layout), the tab no longer
 * shows a workspace, so it forgets the one it had (`forgetTabWorkspace`). Its calls then go
 * without one and are never refused as stale; back in the app, the page rendered then is adopted
 * afresh. Not done when each page's `TabWorkspace` unmounts: that happens on every navigation
 * within the app, where a page rendered for another workspace must still be noticed.
 */
export const TabWorkspaceScope = () => {
  useLayoutEffect(
    () => () => {
      forgetTabWorkspace();
    },
    [],
  );
  return null;
};
