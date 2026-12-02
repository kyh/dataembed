import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import {
  buttonNamed,
  click,
  dialogTitle,
  mount,
  pressEscape,
  settled,
  settledUntil,
} from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, test } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { TestRouter } from "#/test/app-router.tsx";
import { server } from "#/test/msw.ts";

import { ConnectSourceDialog } from "./connect-source-dialog.tsx";

const WORKSPACE = "workspace";

const STORED: DataSource = {
  accessMode: "read_write",
  bridge: null,
  checkedAt: "2026-01-01T00:00:00.000Z",
  connection: {
    ca: null,
    database: "crm",
    host: "db.example.com",
    port: 5432,
    sslMode: "verify-full",
    username: "reader",
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  health: { state: "ok" },
  id: "ds_1",
  introspectedAt: null,
  name: "Production",
  objectCount: 3,
  sample: null,
  schemas: ["public"],
  secretsSet: true,
};

describe("the connect dialog", () => {
  test("a save can't be dismissed while it's out, and its failure shows in the dialog", async (t) => {
    const saved = Promise.withResolvers<Response>();
    const sent: string[] = [];
    server.use(
      http.post("*/api/orpc/bridges/list", ({ request }) => {
        sent.push(request.url);

        return HttpResponse.json({ json: { bridges: [] } });
      }),
      http.post("*/api/orpc/*", async ({ request }) => {
        sent.push(request.url);

        return await saved.promise;
      }),
    );
    const openChanges: boolean[] = [];
    const client = createQueryClient();
    client.setDefaultOptions({
      ...client.getDefaultOptions(),
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
    });

    const page = await mount(
      <TestRouter>
        <QueryClientProvider client={client}>
          <WorkspaceSlug value={WORKSPACE}>
            <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
              <ConnectSourceDialog
                open
                source={STORED}
                onOpenChange={(open) => {
                  openChanges.push(open);
                }}
              />
            </PluginHostContext>
          </WorkspaceSlug>
        </QueryClientProvider>
      </TestRouter>,
    );

    t.onTestFinished(async () => {
      await page.unmount();
      client.clear();
    });
    assert.equal(dialogTitle(), "Edit Production");

    await click(buttonNamed("Save"));
    await settledUntil(() => sent.some((url) => url.endsWith("/dataSources/update")));

    await pressEscape();
    assert.deepEqual(openChanges, [], "Escape doesn't dismiss it while the save is out");
    assert.equal(buttonNamed("Close"), undefined, "nor does a close button show");

    await settled(() => {
      saved.resolve(
        Response.json(
          { json: { code: "BAD_REQUEST", defined: false, message: "The host didn't answer." } },
          { status: 400 },
        ),
      );
    });
    await settledUntil(() => document.body.textContent.includes("The host didn't answer."));
    assert.equal(dialogTitle(), "Edit Production");
    assert.deepEqual(openChanges, []);
  });
});
