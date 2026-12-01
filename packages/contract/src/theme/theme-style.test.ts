import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { themeSchema } from "./theme-schema.ts";
import { themeStyleOf } from "./theme-style.ts";

describe("themeStyleOf", () => {
  test("an empty theme is the base, with no rules", () => {
    assert.equal(themeStyleOf({}), "");
  });

  test("sizes and fonts go on the root, each palette under its mode", () => {
    const style = themeStyleOf({
      colors: { dark: { primary: "#ff7a33" }, light: { primary: "#ff5000" } },
      fonts: { heading: "georgia", sans: "geist" },
      spacing: 0.28,
      uiText: 0.875,
    });

    assert.equal(
      style,
      [
        ":root:root{--font-sans:var(--font-geist);--heading-font:Georgia, Times New Roman, serif;--spacing:0.28rem;--ui-text:0.875rem;}",
        ":root:not(.dark),:root:has(.light){--primary:#ff5000;}",
        ":root.dark:not(:has(.light)){--primary:#ff7a33;}",
      ].join(""),
    );
  });
});

describe("themeSchema", () => {
  test("takes hex in either case and oklch colors", () => {
    assert.ok(
      themeSchema.safeParse({
        colors: {
          light: { accent: "#FF5000CC", background: "oklch(98.9% 0.004 95)", primary: "#ff5000" },
        },
      }).success,
    );
    assert.ok(
      themeSchema.safeParse({ colors: { dark: { border: "oklch(97.6% 0.004 95 / 10%)" } } })
        .success,
    );
  });

  test("refuses a value that could leave its declaration", () => {
    for (const value of [
      "red",
      "#ff5000;}body{display:none",
      "oklch(1 0 0);--x:1",
      "url(https://example.com)",
      "var(--primary)",
    ]) {
      assert.equal(
        themeSchema.safeParse({ colors: { light: { primary: value } } }).success,
        false,
        value,
      );
    }
  });

  test("refuses a token, font or size outside its catalog", () => {
    assert.equal(themeSchema.safeParse({ colors: { light: { "--x": "#000000" } } }).success, false);
    assert.equal(themeSchema.safeParse({ fonts: { sans: "comic-sans" } }).success, false);
    assert.equal(themeSchema.safeParse({ spacing: 1 }).success, false);
  });
});
