import { afterAll, afterEach, beforeAll } from "vitest";

import { server } from "./msw.ts";

// WARNING: listen in beforeAll, not on import: a DOM suite's happy-dom import replaces fetch, and MSW must wrap that one.
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
  server.events.removeAllListeners();
});

afterAll(() => {
  server.close();
});
