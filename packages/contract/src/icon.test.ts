import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ICON_NAMES, iconNameSchema, OBJECT_ICON_NAMES } from "./icon";

/** That every name is a Lucide icon is the compiler's check (`satisfies readonly LucideIconName[]`). */
describe("icon names", () => {
  test("the schema takes a shipped icon and refuses any other name", () => {
    assert.equal(iconNameSchema.safeParse("building").success, true);
    assert.equal(iconNameSchema.safeParse("not-an-icon").success, false);
  });

  test("an object's icons are among the app's, and no name is listed twice", () => {
    const shipped = new Set<string>(ICON_NAMES);
    assert.deepEqual(
      OBJECT_ICON_NAMES.filter((name) => !shipped.has(name)),
      [],
    );
    assert.equal(shipped.size, ICON_NAMES.length);
    assert.equal(new Set(OBJECT_ICON_NAMES).size, OBJECT_ICON_NAMES.length);
  });
});
