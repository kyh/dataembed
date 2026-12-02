import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { buttonNamed, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { test } from "vitest";

import { server } from "#/test/msw.ts";

import { VerifyEmail } from "./verify-email.tsx";

const EMAIL = "operator@example.com";

test("a resend that fails still shows the code already sent, and the boxes to enter it", async (t) => {
  let sends = 0;
  server.use(
    http.post("*/api/auth/email-otp/send-verification-otp", () => {
      sends += 1;

      return sends === 1
        ? HttpResponse.json({ status: true })
        : HttpResponse.json({ code: "TOO_MANY_REQUESTS", message: "Slow down" }, { status: 429 });
    }),
  );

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
