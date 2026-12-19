import assert from "node:assert/strict";
import { test } from "node:test";

import { accessAt } from "../index.ts";
import { inCurrentFormat, WORKSPACE_PLUGIN_FORMAT } from "./workspace-plugin-format.ts";
import { checkWorkspacePluginManifest } from "./workspace-plugin-schema.ts";

const plugin = {
  description: "Notes",
  icon: "list-checks",
  id: "ws-notes",
  instructions: "Answer in two lines.",
  name: "Notes",
};

test("a manifest without a format is read as this build's, and stamped with it", () => {
  assert.deepEqual(inCurrentFormat(plugin), { ...plugin, format: WORKSPACE_PLUGIN_FORMAT });
  assert.equal(checkWorkspacePluginManifest(plugin, accessAt).ok, true);
});

test("a format newer than this build's is refused, naming the format", () => {
  const checked = checkWorkspacePluginManifest(
    { ...plugin, format: WORKSPACE_PLUGIN_FORMAT + 1 },
    accessAt,
  );

  assert.deepEqual(checked.ok ? [] : checked.diagnostics.map(({ path }) => path), ["format"]);
});
