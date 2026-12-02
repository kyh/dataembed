import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeObject } from "@repo/plugin-sdk/testing";
import { click, mount, settled, settledUntil, typeInto } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { TestRouter } from "#/test/app-router.tsx";
import { rpc, server } from "#/test/msw.ts";

import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu.tsx";
import { WorkspaceSlug } from "./workspace-slug.ts";

const WORKSPACE = "workspace";
const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal", slug: "deals" });

const MEMBER: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "member", slug: WORKSPACE },
};

const Opener = () => {
  const open = useOpenCommandMenu();

  return (
    <button type="button" onClick={open}>
      Open menu
    </button>
  );
};

const searchFor = async (t: TestContext, answer: () => Response) => {
  server.use(
    rpc("records", "search", answer),
    rpc("actions", "list", () => HttpResponse.json({ json: { actions: [] } })),
    rpc("plugins", "list", () => HttpResponse.json({ json: { plugins: [] } })),
  );
  const client = createQueryClient();
  client.setDefaultOptions({
    ...client.getDefaultOptions(),
    queries: { ...client.getDefaultOptions().queries, retry: false },
  });
  client.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace: WORKSPACE } }), MEMBER);
  client.setQueryData(orpc.objects.list.queryKey({ input: { workspace: WORKSPACE } }), {
    objects: [{ ...DEALS, visibleFieldCount: 1 }],
    syncing: false,
  });

  const page = await mount(
    <TestRouter>
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
            <CommandMenuProvider>
              <Opener />
              <CommandMenu />
            </CommandMenuProvider>
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>
    </TestRouter>,
  );

  document.body.append(page.container);
  t.onTestFinished(async () => {
    await page.unmount();
    page.container.remove();
    client.clear();
  });

  await click(page.container.querySelector("button"));
  const input = document.body.querySelector('[role="dialog"] input');
  assert.ok(input instanceof HTMLInputElement);
  await settled(() => {
    typeInto(input, "zzz");
  });
};

const shown = () => document.body.querySelector('[role="dialog"]')?.textContent ?? "";

describe("the command menu's record search", () => {
  test("that fails says so, not that nothing was found", async (t) => {
    await searchFor(t, () =>
      Response.json(
        { json: { code: "INTERNAL_SERVER_ERROR", defined: false, message: "The search failed." } },
        { status: 500 },
      ),
    );
    await settledUntil(() => shown().includes("Try again"));
    assert.doesNotMatch(shown(), /Nothing found/u);
  });

  test("that skipped an object names it", async (t) => {
    await searchFor(t, () => Response.json({ json: { results: [], skipped: ["deals"] } }));
    await settledUntil(() => shown().includes("Couldn't search Deals"));
  });
});
