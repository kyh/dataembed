import { createRouterClient } from "@orpc/server";

import type { RequestPrincipal } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { fakeSession } from "./session.ts";
import { fromTestClient } from "./test-client.ts";

export const routerClientFor = (principal: RequestPrincipal, headers = fromTestClient()) =>
  createRouterClient(appRouter, { context: { headers, principal } });

export const sessionClientFor = (userId: string) =>
  routerClientFor({ kind: "user", session: fakeSession({ name: "Someone", userId }) });
