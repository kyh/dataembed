import { createRouterClient } from "@orpc/server";

import type { RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";

export const routerClientFor = (principal: RequestPrincipal, headers = new Headers()) =>
  createRouterClient(appRouter, { context: { headers, principal } });
