import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { toast } from "@repo/ui/components/sonner";
import { WorkspaceSlug } from "@/components/app/workspace-provider";

import { useActionRunner } from "./action-runner";

const WORKSPACE = "workspace";

/** No form is bound to it and it takes no input: its dialog is a confirm. */
const actionInfo = (id: string, title: string): PluginActionInfo => ({
  attributeTypes: [],
  description: `${title} the workspace.`,
  icon: "box",
  id,
  input: { properties: {}, type: "object" },
  pluginId: "runner-kit",
  requires: [],
  target: "workspace",
  title,
});

const PING = actionInfo("ping", "Ping");
const OTHER = actionInfo("other", "Other");

const Runner = () => {
  const { dialog, run } = useActionRunner(null);
  return (
    <>
      <button type="button" onClick={() => run(PING, {})}>
        Run ping
      </button>
      <button type="button" onClick={() => run(OTHER, {})}>
        Run other
      </button>
      {dialog}
    </>
  );
};

const buttonNamed = (name: string) =>
  [...document.body.querySelectorAll("button")].find((button) => button.textContent === name);

const click = (name: string) =>
  settled(() => {
    const button = buttonNamed(name);
    assert.ok(button, `a ${name} button`);
    button.click();
  });

/** A loading button stays focusable, so it says it's disabled rather than being so. */
const isRunning = (name: string) => buttonNamed(name)?.getAttribute("aria-disabled") === "true";

const dialogTitle = () => document.body.querySelector('[role="dialog"] h2')?.textContent ?? null;

const pressEscape = () =>
  settled(() =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })),
  );

/** Every request the runner sends, each answered only when the test says so. */
const holdRequests = (t: TestContext) => {
  const sent: { answer: (response: Response) => void; body: string; url: string }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    sent.push({ answer: resolve, body: String(init.body), url });
    return promise;
  });
  return sent;
};

const mountRunner = async (t: TestContext) => {
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
  });
  const page = await mount(
    <QueryClientProvider client={client}>
      <WorkspaceSlug value={WORKSPACE}>
        <Runner />
      </WorkspaceSlug>
    </QueryClientProvider>,
  );
  // A form submits only while it's in the document.
  document.body.append(page.container);
  t.after(async () => {
    await page.unmount();
    page.container.remove();
    client.clear();
  });
};

describe("useActionRunner", () => {
  test("a run asks first, sends one request, holds while it runs, and closes once done", async (t) => {
    const sent = holdRequests(t);
    const toasts: string[] = [];
    t.mock.method(toast, "success", (message: string) => {
      toasts.push(message);
      return message;
    });
    await mountRunner(t);

    await click("Run ping");
    assert.equal(sent.length, 0, "nothing runs before it's confirmed");
    assert.equal(dialogTitle(), "Ping");

    await click("Ping");
    await settledUntil(() => sent.length > 0);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/plugins\/runAction$/u);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? "null").json, {
      actionId: "ping",
      input: {},
      pluginId: "runner-kit",
      target: {},
      workspace: WORKSPACE,
    });

    await click("Run other");
    await pressEscape();
    await click("Ping");
    assert.equal(sent.length, 1, "one request while it runs");
    assert.equal(dialogTitle(), "Ping");
    assert.ok(isRunning("Ping"), "its submit shows it's running");

    await settled(() =>
      sent[0]?.answer(Response.json({ json: { data: null, kind: "result", message: "Pinged" } })),
    );
    await settledUntil(() => dialogTitle() === null);
    assert.deepEqual(toasts, ["Pinged"]);
  });

  test("a refused run leaves the dialog open with its input, to try again", async (t) => {
    const sent = holdRequests(t);
    await mountRunner(t);

    await click("Run ping");
    await click("Ping");
    await settledUntil(() => sent.length === 1);
    const refuse = (index: number) =>
      settled(() =>
        sent[index]?.answer(
          Response.json(
            {
              json: {
                code: "BAD_REQUEST",
                defined: false,
                message: "Ping can't run here.",
                status: 400,
              },
            },
            { status: 400 },
          ),
        ),
      );
    await refuse(0);
    await settledUntil(() => buttonNamed("Ping") !== undefined && !isRunning("Ping"));
    assert.equal(dialogTitle(), "Ping");

    await click("Ping");
    await settledUntil(() => sent.length === 2);
    await refuse(1);
    await settledUntil(() => !isRunning("Ping"));
    await pressEscape();
    await settledUntil(() => dialogTitle() === null);
  });
});
