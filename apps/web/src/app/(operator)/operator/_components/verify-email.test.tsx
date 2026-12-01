import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { buttonNamed, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { test } from "vitest";

import { fakeFetch } from "#/test/fake-fetch.ts";

const EMAIL = "operator@example.com";

test("a resend that fails still shows the code already sent, and the boxes to enter it", async (t) => {
  let sends = 0;
  fakeFetch(async () => {
    sends += 1;

    return await Promise.resolve(
      sends === 1
        ? Response.json({ status: true })
        : Response.json({ code: "TOO_MANY_REQUESTS", message: "Slow down" }, { status: 429 }),
    );
  });

  // WARNING: better-auth's client keeps the fetch it finds on import: import it after mocking fetch.
  const { VerifyEmail } = await import("./verify-email.tsx");

  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
  });

  const page = await mount(
    <QueryClientProvider client={client}>
      <VerifyEmail email={EMAIL} />
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await page.unmount();
    client.clear();
  });

  const sentShown = () => page.container.textContent?.includes(`code to ${EMAIL}`);

  await settled(() => buttonNamed("Email me a verification code", page.container)?.click());
  await settledUntil(sentShown);

  await settled(() => buttonNamed("Send another code", page.container)?.click());
  await settledUntil(() => client.getMutationCache().getAll().at(-1)?.state.status === "error");

  assert.equal(sends, 2);
  assert.ok(sentShown());
  assert.ok(page.container.querySelector('input[autocomplete="one-time-code"]'));
  assert.equal(buttonNamed("Email me a verification code", page.container), undefined);
});
