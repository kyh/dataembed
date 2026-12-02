import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { Toaster } from "@repo/ui/components/sonner";
import { buttonNamed, mount, settled, settledUntil, typeInto } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { TestRouter } from "#/test/app-router.tsx";
import { server } from "#/test/msw.ts";

import { ObjectSettings } from "./object-settings.tsx";

const workspace = "acme-k3x9q0";

const DEALS = makeObject({
  description: "Sales in flight",
  labelPlural: "Deals",
  labelSingular: "Deal",
  slug: "deals",
});

const FIELDS = [
  makeField({ label: "Name", position: 0, slug: "name" }),
  makeField({ label: "Stage", position: 1, slug: "stage" }),
];

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: workspace },
};

const SAVED: CrmObject = { ...DEALS, description: "Every open opportunity" };

const readsOf = (object: CrmObject) => ({
  get: { fields: FIELDS, object, views: [] },
  list: { objects: [{ ...object, visibleFieldCount: FIELDS.length }], syncing: false },
});

const stubServer = (t: TestContext, reads: "answered" | "failed", saves: unknown[] = []) => {
  const sent: string[] = [];

  const answers = new Map<string, object>([
    ["/api/orpc/activity/undo", { activityIds: ["undid-a1"] }],
    ["/api/orpc/fields/reorder", { activityIds: ["a1"], ok: true }],
    ["/api/orpc/objects/update", { activityIds: [], object: SAVED }],
  ]);

  if (reads === "answered") {
    answers.set("/api/orpc/objects/get", readsOf(SAVED).get);
    answers.set("/api/orpc/objects/list", readsOf(SAVED).list);
  }

  server.use(
    http.post("*/api/orpc/*", async ({ request }) => {
      const { pathname } = new URL(request.url);
      sent.push(pathname);

      if (pathname === "/api/orpc/objects/update" || pathname === "/api/orpc/activity/undo") {
        saves.push(await request.json());
      }

      const answer = answers.get(pathname);

      return answer === undefined
        ? HttpResponse.json(
            { json: { code: "NOT_FOUND", defined: false, message: "Gone" } },
            { status: 404 },
          )
        : HttpResponse.json({ json: answer });
    }),
  );

  return sent;
};

const mountSettings = async (t: TestContext) => {
  const queryClient = createQueryClient();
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

  queryClient.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace } }), ADMIN);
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

  document.body.append(page.container);
  t.onTestFinished(async () => {
    await page.unmount();
    page.container.remove();
    queryClient.clear();
  });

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
    read: async (object: CrmObject) => {
      await settled(() => {
        read(object);
      });
    },
    save,
  };
};

describe("an object's settings", () => {
  test("a typed description outlives the object being read again", async (t) => {
    const { description, read } = await mountSettings(t);
    await settled(() => {
      typeInto(description(), "Every open opportunity");
    });

    await read({ ...DEALS, approxRecords: 120, hidden: true });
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
    await settled(() => {
      typeInto(description(), "Every open opportunity");
    });
    await settled(() => {
      save().click();
    });
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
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
    await settled(() => {
      typeInto(description(), "Every open opportunity");
    });
    await settled(() => {
      save().click();
    });
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.deepEqual(bodies, [
      { json: { description: "Every open opportunity", object: DEALS.id, workspace } },
    ]);
  });

  test("once saved, the form holds what was stored and has nothing left to save", async (t) => {
    const sent = stubServer(t, "answered");
    const { description, queryClient, save } = await mountSettings(t);
    await settled(() => {
      typeInto(description(), "  Every open opportunity  ");
    });
    assert.equal(save().disabled, false);

    await settled(() => {
      save().click();
    });
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.equal(description().value, "Every open opportunity");
    assert.ok(save().disabled, "nothing to save");
  });

  test("a save the page couldn't read back still shows what was stored", async (t) => {
    const sent = stubServer(t, "failed");
    const { description, queryClient, save } = await mountSettings(t);
    await settled(() => {
      typeInto(description(), "  Every open opportunity  ");
    });

    await settled(() => {
      save().click();
    });
    await settledUntil(() => sent.includes("/api/orpc/objects/get"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.equal(description().value, "Every open opportunity");
  });
});

describe("an object's fields", () => {
  test("a reorder offers Undo of the entries it logged", async (t) => {
    const bodies: unknown[] = [];
    const sent = stubServer(t, "answered", bodies);
    const toaster = await mount(<Toaster />);
    t.onTestFinished(toaster.unmount);
    const { queryClient } = await mountSettings(t);
    await settled(() =>
      document.querySelector<HTMLElement>('[aria-label="Move Stage up"]')?.click(),
    );
    await settledUntil(() => buttonNamed("Undo", toaster.container) !== undefined);

    await settled(() => buttonNamed("Undo", toaster.container)?.click());
    await settledUntil(() => sent.includes("/api/orpc/activity/undo"));
    await settledUntil(() => queryClient.isMutating() === 0);
    assert.deepEqual(bodies, [{ json: { activityIds: ["a1"], workspace } }]);
  });
});
