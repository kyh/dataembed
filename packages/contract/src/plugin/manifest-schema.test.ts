import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import type { JsonObject } from "../value/value-schema.ts";
import { pluginIdentitySchema, recordPanelDeclarationSchema } from "./manifest-schema.ts";
import { placesOf, recordPlaceIdSchema } from "./places.ts";

const identity = {
  description: "The open deals by stage.",
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
};

describe("plugin identity", () => {
  test("a bundled or a workspace plugin's id, a name, a description and a shipped icon", () => {
    assert.deepEqual(pluginIdentitySchema.parse(identity), identity);
    assert.equal(pluginIdentitySchema.safeParse({ ...identity, id: "kanban" }).success, true);

    for (const bad of [
      { id: "Pipeline" },
      { icon: "not-an-icon" },
      { name: "" },
      { name: "x".repeat(61) },
      { description: "x".repeat(281) },
      { tier: "core" },
    ]) {
      assert.equal(pluginIdentitySchema.safeParse({ ...identity, ...bad }).success, false);
    }
  });
});

describe("record panel declarations", () => {
  const panel = { icon: "chart-line", id: "chart", place: "record.tabs", title: "Pipeline" };

  test("the record places are the record surface's", () => {
    assert.deepEqual(recordPlaceIdSchema.options, placesOf("record"));
  });

  test("may say where they show", () => {
    const when = { objects: ["deals"] };
    assert.deepEqual(recordPanelDeclarationSchema.parse({ ...panel, when }), { ...panel, when });
  });

  test("a placed panel's order, its ids and its texts are checked", () => {
    assert.equal(
      recordPanelDeclarationSchema.safeParse({ ...panel, default: { order: 10 } }).success,
      true,
    );

    const bads: JsonObject[] = [
      { default: { order: 1.5 } },
      { id: "Chart" },
      { place: "home" },
      { title: "x".repeat(61) },
      { options: {} },
    ];

    for (const bad of bads) {
      assert.equal(
        recordPanelDeclarationSchema.safeParse({ ...panel, ...bad }).success,
        false,
        JSON.stringify(bad),
      );
    }
  });

  test("converts to JSON Schema, for the agents that declare one", () => {
    assert.doesNotThrow(() => z.toJSONSchema(recordPanelDeclarationSchema));
    assert.doesNotThrow(() => z.toJSONSchema(pluginIdentitySchema));
  });
});
