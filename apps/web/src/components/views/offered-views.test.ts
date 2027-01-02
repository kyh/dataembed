import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { fieldRef, fieldRefOptions } from "@repo/contract/field/field-ref";
import type { ViewTypeState } from "@repo/contract/view/view-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { makeField } from "@repo/plugin-sdk/testing";
import { z } from "zod";

import { offeredViews } from "./offered-views.ts";

const DATE = "00000000-0000-4000-8000-00000000000d";

const name = makeField({ slug: "name" });

const day = makeField({ id: DATE, slug: "day", type: "date" });

const viewType = (type: string, options: z.ZodObject, fieldTypes?: string[]) => ({
  declaration: {
    description: type,
    icon: "table" as const,
    id: type,
    options,
    title: type,
    ...(fieldTypes && { when: { fieldTypes } }),
  },
  pluginId: type,
  spec: { fieldRefs: fieldRefOptions(options) },
  type,
});

const TABLE = viewType("table", z.object({}));

const CALENDAR = viewType("calendar", z.object({ dateField: fieldRef({ types: ["date"] }) }), [
  "date",
]);

const PIE = viewType("pie", z.object({ measure: fieldRef({ types: ["number"] }).optional() }));

const SCATTER = viewType("scatter", z.object({ x: fieldRef({ types: ["number"] }) }));

const view = (type: string, position: number, typeState: ViewTypeState = "available") => ({
  config: emptyViewConfig(),
  id: `${type}-${position}`,
  mine: [],
  name: type,
  objectId: "launches",
  position,
  type,
  typeState,
});

const offered = (overrides: Partial<Parameters<typeof offeredViews>[0]> = {}) =>
  offeredViews({
    fields: [name, day],
    mayCreate: true,
    object: { labelFieldId: name.id, slug: "launches" },
    onPluginIds: new Set(["table", "calendar", "pie", "scatter"]),
    viewTypes: [TABLE, CALENDAR, PIE, SCATTER],
    views: [],
    ...overrides,
  }).map((choice) =>
    choice.kind === "saved" ? choice.view.id : [choice.viewType.type, choice.options],
  );

describe("the views an object is offered in", () => {
  test("a type that fits starts on the first field that does; one that can't isn't offered", () => {
    const withoutDates = [
      ["table", {}],
      ["pie", {}],
    ];

    assert.deepEqual(offered(), [
      ["table", {}],
      ["calendar", { dateField: DATE }],
      ["pie", {}],
    ]);
    assert.deepEqual(offered({ fields: [name] }), withoutDates);
    assert.deepEqual(offered({ fields: [name, { ...day, hidden: true }] }), withoutDates);
  });

  test("a field of the type an option names first starts it, and never free text, an id or the name", () => {
    const stage = makeField({ slug: "stage", type: "select" });
    const note = makeField({ slug: "note" });
    const key = makeField({ isPrimaryKey: true, slug: "code" });
    const chart = viewType("chart", z.object({ by: fieldRef({ types: ["select", "text"] }) }));
    const charted = { onPluginIds: new Set(["chart"]), viewTypes: [chart] };

    assert.deepEqual(offered({ ...charted, fields: [key, name, stage] }), [
      ["chart", { by: stage.id }],
    ]);
    assert.deepEqual(offered({ ...charted, fields: [key, name, note] }), []);
  });

  test("saved views come first, by position, and stand for their type", () => {
    assert.deepEqual(offered({ views: [view("table", 2), view("table", 1)] }), [
      "table-1",
      "table-2",
      ["calendar", { dateField: DATE }],
      ["pie", {}],
    ]);
  });

  test("a view whose plugin is off or whose fields are gone isn't offered, saved or new", () => {
    assert.deepEqual(
      offered({
        fields: [name],
        onPluginIds: new Set(["table", "calendar"]),
        views: [view("calendar", 1), view("pie", 2, "plugin_off")],
      }),
      [["table", {}]],
    );
  });

  test("who may not make a view is offered only saved ones", () => {
    assert.deepEqual(offered({ mayCreate: false, views: [view("table", 1)] }), ["table-1"]);
  });
});
