import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { QueryClientProvider } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import { createQueryClient } from "@/orpc/query-client";

const buttonNamed = (container: HTMLElement, name: string) => {
  const button = [...container.querySelectorAll("button")].find(
    (each) => each.textContent === name,
  );
  assert.ok(button, `a ${name} button`);
  return button;
};

const spins = (button: HTMLButtonElement) => button.querySelector('[data-slot="spinner"]') !== null;

/** Disabled outright, or (while it spins) still focusable but saying so. */
const isDisabled = (button: HTMLButtonElement) =>
  button.disabled || button.getAttribute("aria-disabled") === "true";

describe("ConsentForm", () => {
  test("the pressed answer spins, the other waits, and a refusal gives both back", async (t) => {
    const answers: ((response: Response) => void)[] = [];
    t.mock.method(globalThis, "fetch", () => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      answers.push(resolve);
      return promise;
    });
    // better-auth's client keeps the `fetch` there was when it was made: the form loads after the stub.
    const { ConsentForm } = await import("./consent-form");
    const toasts: string[] = [];
    t.mock.method(toast, "error", (message: string) => {
      toasts.push(message);
      return message;
    });
    const client = createQueryClient();
    client.setDefaultOptions({
      ...client.getDefaultOptions(),
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
    });
    const page = await mount(
      <QueryClientProvider client={client}>
        <ConsentForm
          app={{ name: "Test app", verifiedDomain: "example.com" }}
          offlineAccess
          redirectTo="example.com"
          requested={["read", "write"]}
          workspace={{ name: "Acme", role: "owner" }}
        />
      </QueryClientProvider>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });
    const allow = buttonNamed(page.container, "Allow");
    const deny = buttonNamed(page.container, "Deny");

    await settled(() => deny.click());
    await settledUntil(() => answers.length > 0);
    assert.ok(spins(deny), "Deny spins");
    assert.ok(isDisabled(deny));
    assert.equal(spins(allow), false, "Allow doesn't");
    assert.ok(isDisabled(allow), "Allow waits");

    await settled(() =>
      answers[0]?.(
        Response.json(
          { error: "access_denied", error_description: "Refused for test" },
          { status: 403 },
        ),
      ),
    );
    await settledUntil(() => !spins(deny));
    assert.deepEqual(toasts, ["Refused for test"]);
    assert.equal(isDisabled(deny), false);
    assert.equal(isDisabled(allow), false);
  });
});
