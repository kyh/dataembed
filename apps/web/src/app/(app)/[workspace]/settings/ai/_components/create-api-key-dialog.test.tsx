import { click, mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { CreatedApiKey } from "@repo/contract/ai/ai-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { CreateApiKeyDialog } from "./create-api-key-dialog";

const WORKSPACE = "workspace";
const TOKEN = "de_secret-token";

const SUMMARY: WorkspaceSummary = {
  dataSourceCount: 0,
  objectCount: 0,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "org", name: "Workspace", role: "owner", slug: WORKSPACE },
};

const CREATED: CreatedApiKey = {
  apiKey: {
    createdAt: "2026-06-01T00:00:00.000Z",
    createdByName: "Ada",
    expiresAt: null,
    id: "key",
    issuedByName: null,
    lastUsedAt: null,
    name: "Script",
    prefix: "de_secr…",
    scope: "write",
    status: "active",
  },
  token: TOKEN,
};

const buttonNamed = (name: string) =>
  [...document.body.querySelectorAll("button")].find((button) => button.textContent === name);

const dialogTitle = () => document.body.querySelector('[role="dialog"] h2')?.textContent ?? null;

const pressEscape = () =>
  settled(() =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })),
  );

/** Types `value` as a person would: React reads it through the input's own value setter. */
const typeInto = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("CreateApiKeyDialog", () => {
  test("it can't be dismissed while the key is being made, then shows its token", async (t) => {
    const created = Promise.withResolvers<Response>();
    const sent: string[] = [];
    t.mock.method(globalThis, "fetch", (url: string) => {
      sent.push(url);
      return url.endsWith("/apiKeys/create")
        ? created.promise
        : Promise.resolve(Response.json({ json: SUMMARY }));
    });
    const openChanges: boolean[] = [];
    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });
    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
            <Suspense>
              <CreateApiKeyDialog
                open
                origin="https://example.com"
                onOpenChange={(next) => openChanges.push(next)}
              />
            </Suspense>
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });
    await settledUntil(() => dialogTitle() === "Create an API key");

    await pressEscape();
    assert.deepEqual(openChanges, [false], "Escape dismisses it while nothing is pending");
    openChanges.length = 0;

    const name = document.body.querySelector('[role="dialog"] input');
    assert.ok(name instanceof HTMLInputElement);
    await settled(() => typeInto(name, "Script"));
    await click(buttonNamed("Create key"));
    await settledUntil(() => sent.some((url) => url.endsWith("/apiKeys/create")));

    await pressEscape();
    assert.deepEqual(openChanges, [], "Escape doesn't dismiss it while the key is being made");
    assert.equal(dialogTitle(), "Create an API key");
    assert.equal(buttonNamed("Cancel")?.disabled, true);
    const radios = [...document.body.querySelectorAll('[role="radio"]')];
    assert.ok(radios.length > 0);
    assert.ok(
      radios.every((radio) => radio.getAttribute("aria-disabled") === "true"),
      "the scope is locked while the key is being made",
    );

    await settled(() => created.resolve(Response.json({ json: CREATED })));
    await settledUntil(() => dialogTitle() === "“Script” is ready");
    assert.ok(document.body.textContent?.includes(TOKEN));

    await click(buttonNamed("Done"));
    assert.deepEqual(openChanges, [false]);
  });
});
