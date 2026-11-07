import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PluginHost } from "@repo/plugin-sdk/app";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import { detailTexts } from "./related-panel-details";

const closes = makeAttribute({ slug: "closes", type: "timestamp" });
const instant = "2026-10-25T15:04:00.000Z";

const format: PluginHost["fields"]["format"] = (_attribute, value, options) =>
  `${String(value)} ${options?.viewer ? "in the viewer's zone" : "pinned"}`;

describe("a related row's details", () => {
  it("stay pinned until hydrated, so the first client render matches the server's", () => {
    assert.deepEqual(detailTexts(format, [closes], { [closes.id]: instant }, false), [
      { id: closes.id, text: `${instant} pinned` },
    ]);
  });

  it("read in the viewer's zone once hydrated", () => {
    assert.deepEqual(detailTexts(format, [closes], { [closes.id]: instant }, true), [
      { id: closes.id, text: `${instant} in the viewer's zone` },
    ]);
  });
});
