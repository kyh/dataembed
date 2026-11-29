import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { selectOptionColorSchema } from "../field/field-schema";
import { FRAME_CLASSES, FRAME_STYLES } from "./frame-styles";

describe("a frame's styles", () => {
  test("style every class authors are told about", () => {
    for (const name of Object.keys(FRAME_CLASSES)) {
      assert.ok(FRAME_STYLES.includes(`.${name}{`) || FRAME_STYLES.includes(`.${name}[`), name);
    }
  });

  test("give a badge's dot every select option color", () => {
    for (const color of selectOptionColorSchema.options) {
      assert.ok(FRAME_STYLES.includes(`[data-color="${color}"]{--de-dot:`), color);
    }
  });

  test("can't end the style element they sit in", () => {
    assert.ok(!FRAME_STYLES.includes("</"));
  });
});
