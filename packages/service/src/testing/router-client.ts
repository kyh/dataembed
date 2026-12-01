import { createRouterClient } from "@orpc/server";

import type { RequestPrincipal } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { fakeSession } from "./session.ts";

export const routerClientFor = (principal: RequestPrincipal, headers = new Headers()) =>
  createRouterClient(appRouter, { context: { headers, principal } });

export const sessionClientFor = (userId: string) =>
  routerClientFor({ kind: "user", session: fakeSession({ name: "Someone", userId }) });
