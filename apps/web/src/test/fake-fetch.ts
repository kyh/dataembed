import { vi } from "vitest";

type Answer = (url: string, init: RequestInit) => Promise<Response> | Response;

/** Answers this test's requests with `answer`, by the URL and init the oRPC link sends. */
export const fakeFetch = (answer: Answer) => {
  const answerRequest = async (input: RequestInfo | URL, init: RequestInit = {}) =>
    await answer(input instanceof Request ? input.url : String(input), init);

  // oxlint-disable-next-line landmines-testing/no-test-doubles -- stands in for the app server, which a component test doesn't run
  return vi.spyOn(globalThis, "fetch").mockImplementation(answerRequest);
};
