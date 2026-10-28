/**
 * Test-only: the app router called in-process as a principal (a session, an API key, or a
 * credential that was refused), as the route handlers' context would carry it. Not imported by
 * application code.
 */
import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import type { RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";

export const routerClientFor = (principal: RequestPrincipal, headers = new Headers()) =>
  createRouterClient(appRouter, { context: { db, headers, principal } });
