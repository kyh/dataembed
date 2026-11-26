import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { toast } from "@repo/ui/components/sonner";
import {
  buttonNamed,
  click,
  mount,
  pressEscape,
  settled,
  settledUntil,
  typeInto,
} from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { AddFieldSheet, FieldEditorSheet } from "./field-editor-sheet";

const WORKSPACE = "workspace";
const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal", slug: "deals" });
const NAME = makeField({ label: "Name", objectId: DEALS.id, slug: "name" });

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: WORKSPACE },
};

const answered = async (url: string, answers: Record<string, () => Promise<Response>>) =>
  await (Object.entries(answers).find(([path]) => url.endsWith(path))?.[1]() ??
    Promise.resolve(Response.json({ json: null })));

const mountSheet = async (t: TestContext, sheet: ReactNode) => {
  const client = createQueryClient();
  client.setDefaultOptions({
    ...client.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  client.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace: WORKSPACE } }), ADMIN);

  const page = await mount(
    <QueryClientProvider client={client}>
      <WorkspaceSlug value={WORKSPACE}>
        <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>{sheet}</PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.after(async () => {
    await page.unmount();
    client.clear();
  });
};

const sheetTitle = () => document.body.querySelector('[role="dialog"] h2')?.textContent ?? null;

describe("the field sheets", () => {
  test("an edit can't be dismissed while it saves, then offers Undo", async (t) => {
    const saved = Promise.withResolvers<Response>();
    t.mock.method(
      globalThis,
      "fetch",
      async (url: string) =>
        await answered(url, { "/fields/update": async () => await saved.promise }),
    );
    const closes: string[] = [];
    await mountSheet(
      t,
      <FieldEditorSheet
        field={NAME}
        fields={[NAME]}
        object={DEALS}
        onClose={() => {
          closes.push("closed");
        }}
      />,
    );
    assert.equal(sheetTitle(), "Edit Name");

    await click(buttonNamed("Save"));
    await pressEscape();
    assert.deepEqual(closes, [], "Escape doesn't dismiss it while the edit is out");
    assert.equal(buttonNamed("Close"), undefined, "nor does a close button show");

    await settled(() => {
      saved.resolve(Response.json({ json: { activityIds: ["e1"], field: NAME } }));
    });
    await settledUntil(() => closes.length > 0);
    assert.ok(
      toast.getHistory().some((entry) => "title" in entry && entry.title === "Name saved"),
      "the edit offers Undo",
    );
  });

  test("a new column can't be dismissed while it runs, and its refusal shows in the sheet", async (t) => {
    const changed = Promise.withResolvers<Response>();
    const sent: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string) => {
      sent.push(url);

      return await answered(url, {
        "/schema/change": async () => await changed.promise,
        "/schema/preview": async () =>
          await Promise.resolve(
            Response.json({
              json: { refusal: null, statements: ['ALTER TABLE "deals" ADD COLUMN "stage" text'] },
            }),
          ),
      });
    });
    const openChanges: boolean[] = [];
    await mountSheet(
      t,
      <AddFieldSheet
        fields={[NAME]}
        object={DEALS}
        open
        onOpenChange={(open) => {
          openChanges.push(open);
        }}
      />,
    );
    assert.equal(sheetTitle(), "New field");

    const label = document.body.querySelector('[role="dialog"] input');
    assert.ok(label instanceof HTMLInputElement);
    await settled(() => {
      typeInto(label, "Stage");
    });
    await settledUntil(() => document.body.textContent.includes("Runs on the database"));
    await click(buttonNamed("Add column"));
    await settledUntil(() => sent.some((url) => url.endsWith("/schema/change")));

    await pressEscape();
    assert.deepEqual(openChanges, [], "Escape doesn't dismiss it while the column is added");

    await settled(() => {
      changed.resolve(
        Response.json(
          {
            json: {
              code: "FORBIDDEN",
              defined: false,
              message: "The role may not alter deals.",
            },
          },
          { status: 403 },
        ),
      );
    });
    await settledUntil(() => document.body.textContent.includes("The role may not alter deals."));
    assert.equal(sheetTitle(), "New field");
    assert.deepEqual(openChanges, []);
  });
});
