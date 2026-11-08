import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import type { JsonObject } from "../crm/value-schema";
import {
  panelDeclarationSchema,
  pluginIdentitySchema,
  recordSlotIdSchema,
} from "./manifest-schema";
import { SLOT_IDS, slotsOf } from "./slots";

const identity = {
  description: "The open deals by stage.",
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
};

const panel = { icon: "chart-line", id: "chart", title: "Pipeline" };

const messagesOf = (declaration: JsonObject) => {
  const parsed = panelDeclarationSchema.safeParse(declaration);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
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

describe("panel declarations", () => {
  test("the record slots are the record surface's, and every slot takes a panel", () => {
    assert.deepEqual(recordSlotIdSchema.options, slotsOf("record"));
    for (const slot of SLOT_IDS) {
      assert.deepEqual(messagesOf({ ...panel, slot }), [], slot);
    }
  });

  test("a record panel may say where it shows; another slot's may not", () => {
    const when = { objects: ["deals"] };
    assert.deepEqual(panelDeclarationSchema.parse({ ...panel, slot: "record.tabs", when }), {
      ...panel,
      slot: "record.tabs",
      when,
    });
    assert.deepEqual(messagesOf({ ...panel, slot: "home.main", when }), [
      "Only a record page's panels (record.aside, record.tabs) take a when",
    ]);
  });

  test("a placed panel's order, its ids and its texts are checked", () => {
    assert.equal(
      panelDeclarationSchema.safeParse({ ...panel, default: { order: 10 }, slot: "home.main" })
        .success,
      true,
    );
    const bads: JsonObject[] = [
      { default: { order: 1.5 } },
      { id: "Chart" },
      { slot: "home.footer" },
      { title: "x".repeat(61) },
      { options: {} },
    ];
    for (const bad of bads) {
      assert.notDeepEqual(
        messagesOf({ ...panel, slot: "home.main", ...bad }),
        [],
        JSON.stringify(bad),
      );
    }
  });

  test("converts to JSON Schema, for the agents that declare one", () => {
    assert.doesNotThrow(() => z.toJSONSchema(panelDeclarationSchema));
    assert.doesNotThrow(() => z.toJSONSchema(pluginIdentitySchema));
  });
});
