import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { getActionForm, getFieldTypeApp, parsePluginFieldType, PLUGIN_APPS } from "./registry";

describe("plugin app registry", () => {
  test("registers each plugin once", () => {
    const ids = PLUGIN_APPS.map((app) => app.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(ids.toSorted(), ["ai-enrich", "copilot-instructions", "web-search"]);
  });

  test("splits plugin field types and leaves core types alone", () => {
    assert.deepEqual(parsePluginFieldType("ai-enrich/ai"), {
      localType: "ai",
      pluginId: "ai-enrich",
    });
    assert.equal(parsePluginFieldType("text"), null);
    assert.equal(parsePluginFieldType("/ai"), null);
    assert.equal(parsePluginFieldType("ai-enrich/"), null);
  });

  test("finds a plugin field type's cell and config form", () => {
    const app = getFieldTypeApp("ai-enrich/ai");
    assert.equal(app?.pluginId, "ai-enrich");
    assert.ok(app?.Cell);
    assert.ok(app.ConfigForm);
    assert.equal(getFieldTypeApp("ai-enrich/nope"), null);
    assert.equal(getFieldTypeApp("select"), null);
  });

  test("finds custom action forms, and nothing for schema-driven actions", () => {
    assert.ok(getActionForm("web-search", "find-records"));
    assert.equal(getActionForm("ai-enrich", "run-column"), null);
    assert.equal(getActionForm("missing", "find-records"), null);
  });
});
