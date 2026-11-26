import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { TestContext } from "node:test";

import { toast } from "@repo/ui/components/sonner";
import { buttonNamed, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";

import { createQueryClient } from "@/orpc/query-client";

let respond: () => Promise<Response> = async () => await Promise.reject(new Error("No answer set"));

mock.method(globalThis, "fetch", async () => await respond());

const { ConsentForm } = await import("./consent-form");

const spins = (button: HTMLButtonElement) => button.querySelector('[data-slot="spinner"]') !== null;

const isDisabled = (button: HTMLButtonElement) =>
  button.disabled || button.getAttribute("aria-disabled") === "true";

const pageShow = async (persisted: boolean) => {
  await settled(() => {
    const event = new Event("pageshow");
    Object.defineProperty(event, "persisted", { value: persisted });
    window.dispatchEvent(event);
  });
};

const mountForm = async (t: TestContext) => {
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
  const allow = buttonNamed("Allow", page.container);
  const deny = buttonNamed("Deny", page.container);
  assert.ok(allow && deny, "an Allow and a Deny button");

  return { allow, client, deny };
};

describe("ConsentForm", () => {
  test("the pressed answer spins, the other waits, and a refusal gives both back", async (t) => {
    const answers: ((response: Response) => void)[] = [];
    respond = async () => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      answers.push(resolve);

      return await promise;
    };

    const toasts: string[] = [];
    t.mock.method(toast, "error", (message: string) => {
      toasts.push(message);

      return message;
    });
    const { allow, deny } = await mountForm(t);

    await settled(() => {
      deny.click();
    });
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

  test("an answer sent stays in flight until Back restores the page from the cache", async (t) => {
    respond = async () => await Promise.resolve(Response.json({}));
    const { allow, client, deny } = await mountForm(t);

    await settled(() => {
      allow.click();
    });
    await settledUntil(() => client.isMutating() === 0);
    assert.ok(spins(allow), "Allow spins while the browser leaves");
    assert.ok(isDisabled(deny));

    await pageShow(false);
    assert.ok(spins(allow), "a fresh load isn't a restore");
    await pageShow(true);
    assert.equal(spins(allow), false);
    assert.equal(isDisabled(allow), false);
    assert.equal(isDisabled(deny), false);
  });
});
