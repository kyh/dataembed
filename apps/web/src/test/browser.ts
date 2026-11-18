/**
 * A browser for `react-dom/client` under node:test. It must load first: React DOM and TanStack
 * Query look for `window` as they load (`client-render.ts` imports it in that order).
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import * as React from "react";

GlobalRegistrator.register({ url: "http://localhost" });

// tsx reads `apps/web`'s tsconfig, whose `include` leaves `@repo/ui` on the classic JSX runtime.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, React });
