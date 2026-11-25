/**
 * Whether the side panel was left docked, `"true"` or `"false"`, as shadcn's sidebar keeps its own
 * (`sidebar_state`). Not in the provider's module: the workspace layout reads it on the server, and
 * a `"use client"` module's exports reach a server component only as references.
 */
export const BESIDE_COOKIE = "beside_state";
