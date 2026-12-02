import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { View } from "@repo/contract/view/view-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { makeObject } from "@repo/plugin-sdk/testing";
import {
  buttonNamed,
  click,
  dialogTitle,
  mount,
  pressEscape,
  settled,
  settledUntil,
  typeInto,
} from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { http } from "msw";
import { describe, test } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";
import { server } from "#/test/msw.ts";

import { NewViewDialog } from "./new-view-dialog.tsx";
import type { ViewSaveOutcome } from "./view-edits.ts";

const WORKSPACE = "workspace";
const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal", slug: "deals" });

const PIPELINE = {
  config: emptyViewConfig(),
  id: "v1",
  mine: [],
  name: "Pipeline",
  objectId: DEALS.id,
  position: 0,
  type: "table",
  typeState: "available",
} satisfies View;

const boardType = () => {
  const board = appRegistry.viewType("kanban/board");
  assert.ok(board, "the board view type");

  return {
    ...board,
    declaration: { ...board.declaration, options: z.object({ heading: z.string().min(1) }) },
  };
};

describe("the new view dialog", () => {
  test("a change can't be dismissed while it saves, then shows the view and offers Undo", async (t) => {
    const flushed = Promise.withResolvers<ViewSaveOutcome>();
    const saved = Promise.withResolvers<Response>();
    server.use(http.post("*/api/orpc/*", async () => await saved.promise));
    const closes: string[] = [];
    const shown: string[] = [];
    const undoable: string[] = [];
    const client = createQueryClient();
    client.setDefaultOptions({
      ...client.getDefaultOptions(),
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
    });

    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <NewViewDialog
            fields={[]}
            flush={async () => await flushed.promise}
            object={DEALS}
            onChanged={({ activityIds }) => {
              undoable.push(...activityIds);
            }}
            onClose={() => {
              closes.push("closed");
            }}
            onDone={(viewId) => {
              shown.push(viewId);
            }}
            target={{ kind: "change", view: PIPELINE, viewType: boardType() }}
          />
        </WorkspaceSlug>
      </QueryClientProvider>,
    );

    t.onTestFinished(async () => {
      await page.unmount();
      client.clear();
    });
    assert.equal(dialogTitle(), "Change to board");

    const heading = document.body.querySelector('[role="dialog"] input');
    assert.ok(heading instanceof HTMLInputElement);
    await settled(() => {
      typeInto(heading, "Stage");
    });
    await click(buttonNamed("Change"));

    await pressEscape();
    assert.deepEqual(closes, [], "Escape doesn't dismiss it while the view's edits flush");
    assert.equal(buttonNamed("Cancel")?.disabled, true);

    await settled(() => {
      flushed.resolve("saved");
    });
    await pressEscape();
    await click(buttonNamed("Cancel"));
    assert.deepEqual(closes, [], "nor while the change is out");
    assert.equal(dialogTitle(), "Change to board");

    await settled(() => {
      saved.resolve(
        Response.json({
          json: { activityIds: ["e1"], view: { ...PIPELINE, type: "kanban/board" } },
        }),
      );
    });
    await settledUntil(() => shown.length > 0);
    assert.deepEqual(shown, ["v1"]);
    assert.deepEqual(undoable, ["e1"], "the change is offered to undo");
    assert.deepEqual(closes, ["closed"]);
  });
});
