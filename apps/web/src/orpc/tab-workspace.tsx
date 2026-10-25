"use client";

import { useLayoutEffect } from "react";

import { rememberTabWorkspace } from "./react";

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
