import { createRouterClient } from "@orpc/server";

import type { RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";
import { fakeSession } from "./session";

export const routerClientFor = (principal: RequestPrincipal, headers = new Headers()) =>
  createRouterClient(appRouter, { context: { headers, principal } });

export const sessionClientFor = (userId: string) =>
  routerClientFor({ kind: "session", session: fakeSession({ name: "Someone", userId }) });
