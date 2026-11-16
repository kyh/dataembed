import { buttonNamed, mount, settled, settledUntil, typeInto } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClientProvider } from "@tanstack/react-query";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";
import { TestRouter } from "@/testing/app-router";

import { ObjectSettings } from "./object-settings";

const workspace = "acme-k3x9q0";

const DEALS = makeObject({
  description: "Sales in flight",
  labelPlural: "Deals",
  labelSingular: "Deal",
  slug: "deals",
});
const ATTRIBUTES = [makeAttribute({ slug: "name" })];

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: workspace },
};

const SAVED: CrmObject = { ...DEALS, description: "Every open opportunity" };

/** What the page reads of the object: itself, and the list its name is checked against. */
const readsOf = (object: CrmObject) => ({
  get: { attributes: ATTRIBUTES, object, views: [] },
  list: { objects: [{ ...object, visibleFieldCount: ATTRIBUTES.length }], syncing: false },
});

/**
 * A server that stores a save as `SAVED`, then answers the reads its `invalidates` names or fails
 * them. Returns the path of each call, and adds each save's body to `saves`.
 */
const stubServer = (t: TestContext, reads: "answered" | "failed", saves: unknown[] = []) => {
  const sent: string[] = [];
  const answers = new Map<string, object>([
    ["/api/orpc/objects/update", { activityIds: [], object: SAVED }],
  ]);
  if (reads === "answered") {
    answers.set("/api/orpc/objects/get", readsOf(SAVED).get);
    answers.set("/api/orpc/objects/list", readsOf(SAVED).list);
  }
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    sent.push(pathname);
    if (pathname === "/api/orpc/objects/update") {
      saves.push(JSON.parse(String(init?.body)));
    }
    const answer = answers.get(pathname);
    return Promise.resolve(
      answer === undefined
        ? Response.json(
            { json: { code: "NOT_FOUND", defined: false, message: "Gone" } },
            { status: 404 },
          )
        : Response.json({ json: answer }),
    );
  });
  return sent;
};

/** The settings page of Deals, and `read`: the page reading the object again, as it then is. */
const mountSettings = async (t: TestContext) => {
  const queryClient = createQueryClient();
  // No garbage-collection timer is left to keep the test process alive.
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  const read = (object: CrmObject) => {
    const { get, list } = readsOf(object);
    queryClient.setQueryData(orpc.objects.list.queryKey({ input: { workspace } }), list);
    queryClient.setQueryData(
      orpc.objects.get.queryKey({ input: { object: DEALS.slug, workspace } }),
      get,
    );
  };
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), ADMIN);
  read(DEALS);
  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
          <TestRouter>
            <ObjectSettings slug={DEALS.slug} />
          </TestRouter>
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );
  // A form submits only while it's in the document.
  document.body.append(page.container);
  t.after(async () => {
    await page.unmount();
    page.container.remove();
    queryClient.clear();
  });
  /** Queried at each use: a form mounted afresh has new inputs. */
  const description = () => {
    const input = page.container.querySelector('input[name="description"]');
    assert.ok(input instanceof HTMLInputElement, "the description input");
    return input;
  };
  const save = () => {
    const button = buttonNamed("Save changes", page.container);
    assert.ok(button, "the Save changes button");
    return button;
  };
  return {
    description,
    queryClient,
    read: (object: CrmObject) => settled(() => read(object)),
    save,
  };
};

describe("an object's settings", () => {
  test("a typed description outlives the object being read again", async (t) => {
    const { description, read } = await mountSettings(t);
    await settled(() => typeInto(description(), "Every open opportunity"));

    // Someone hid the table, and a sync counted its rows again.
    await read({ ...DEALS, approxRows: 120, isHidden: true });
    assert.equal(description().value, "Every open opportunity");
  });

  test("a form nobody typed in follows the object", async (t) => {
    const { description, read, save } = await mountSettings(t);
    assert.equal(description().value, "Sales in flight");

    await read({ ...DEALS, description: "Renamed by a teammate" });
    assert.equal(description().value, "Renamed by a teammate");
    assert.ok(save().disabled, "nothing to save");
  });

  test("a form someone only clicked through still follows the object", async (t) => {
    const { description, read, save } = await mountSettings(t);
    await settled(() => {
      description().focus();
      description().blur();
    });

    await read({ ...DEALS, description: "Renamed by a teammate", labelPlural: "Opportunities" });
    assert.equal(description().value, "Renamed by a teammate");
    assert.ok(save().disabled, "nothing to save");
  });

  test("an undone save shows the object as it is again", async (t) => {
    const sent = stubServer(t, "answered");
    const { description, queryClient, read, save } = await mountSettings(t);
    await settled(() => typeInto(description(), "Every open opportunity"));
    await settled(() => save().click());
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    // Reaching for the toast's Undo leaves the input.
    await settled(() => {
      description().focus();
      description().blur();
    });

    await read(DEALS);
    assert.equal(description().value, "Sales in flight");
    assert.ok(save().disabled, "nothing to save");
  });

  test("a save sends only what the form changed", async (t) => {
    const bodies: unknown[] = [];
    const sent = stubServer(t, "answered", bodies);
    const { description, queryClient, save } = await mountSettings(t);
    await settled(() => typeInto(description(), "Every open opportunity"));
    await settled(() => save().click());
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.deepEqual(bodies, [
      { json: { description: "Every open opportunity", object: DEALS.id, workspace } },
    ]);
  });

  test("once saved, the form holds what was stored and has nothing left to save", async (t) => {
    const sent = stubServer(t, "answered");
    const { description, queryClient, save } = await mountSettings(t);
    await settled(() => typeInto(description(), "  Every open opportunity  "));
    assert.equal(save().disabled, false);

    await settled(() => save().click());
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.equal(description().value, "Every open opportunity");
    assert.ok(save().disabled, "nothing to save");
  });

  test("a save the page couldn't read back still shows what was stored", async (t) => {
    const sent = stubServer(t, "failed");
    const { description, queryClient, save } = await mountSettings(t);
    await settled(() => typeInto(description(), "  Every open opportunity  "));

    await settled(() => save().click());
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.equal(description().value, "Every open opportunity");
  });
});
