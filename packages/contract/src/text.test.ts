import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  countLabel,
  firstLine,
  formatCount,
  humanize,
  listSome,
  oneLine,
  pluralize,
  pluralNoun,
  truncate,
} from "./text";

describe("truncate", () => {
  test("keeps text that fits as it is", () => {
    assert.equal(truncate("Acme", 4), "Acme");
    assert.equal(truncate("", 4), "");
  });

  test("cuts long text to the limit, ending in an ellipsis", () => {
    assert.equal(truncate("Bartholomew Quincy", 10), "Bartholom…");
    assert.equal(truncate("Bartholomew Quincy", 10).length, 10);
  });

  test("cuts between characters as a reader sees them", () => {
    assert.equal(
      truncate(`${"a".repeat(8)}👩\u200D💻`, 12),
      `${"a".repeat(8)}…`,
      "not half an emoji",
    );
    assert.equal(truncate("e\u0301e\u0301e\u0301", 4), "e\u0301…", "not a letter without its mark");
  });

  test("drops the spaces the cut leaves before the ellipsis", () => {
    assert.equal(truncate("Find companies in Berlin", 6), "Find…");
  });
});

describe("oneLine and firstLine", () => {
  test("oneLine puts every run of whitespace on one line as one space", () => {
    assert.equal(oneLine("  Deal\n\nnotes\tfor   Q3 ", 100), "Deal notes for Q3");
    assert.equal(oneLine("one two three", 8), "one two…");
  });

  test("firstLine keeps the first line only", () => {
    assert.equal(firstLine("\n  Bad request\nat line 2", 100), "Bad request");
    assert.equal(firstLine("Bad request", 4), "Bad…");
  });
});

describe("pluralize", () => {
  test("counts with the noun, plural for every count but one", () => {
    assert.equal(pluralize(1, "cell"), "1 cell");
    assert.equal(pluralize(3, "row"), "3 rows");
    assert.equal(pluralize(0, "record"), "0 records");
    assert.equal(pluralize(2, "field type"), "2 field types");
  });

  test("pluralNoun is the noun alone", () => {
    assert.equal(pluralNoun(1, "table"), "table");
    assert.equal(pluralNoun(5, "table"), "tables");
  });
});

describe("listSome", () => {
  test("lists every item up to the cap, then says how many more there are", () => {
    assert.equal(listSome([], 3), "");
    assert.equal(listSome(["a", "b"], 3), "a, b");
    assert.equal(listSome(["a", "b", "c", "d", "e"], 2), "a, b, and 3 more");
  });
});

describe("formatCount", () => {
  test("groups thousands, the same in every locale", () => {
    assert.equal(formatCount(0), "0");
    assert.equal(formatCount(999), "999");
    assert.equal(formatCount(1204), "1,204");
    assert.equal(formatCount(12_345_678), "12,345,678");
  });
});

describe("countLabel", () => {
  test("an exact total is the count", () => {
    assert.equal(countLabel({ count: 1204, exact: true }, false), "1,204");
    assert.equal(countLabel({ count: 3, exact: true }, true), "3");
  });

  test("an estimate reads as about, a capped filtered count as at least", () => {
    assert.equal(countLabel({ count: 1204, exact: false }, false), "~1,204");
    assert.equal(countLabel({ count: 10_000, exact: false }, true), "10,000+");
  });

  test("no total shows nothing", () => {
    assert.equal(countLabel(null, false), null);
    assert.equal(countLabel(null, true), null);
  });
});

describe("humanize", () => {
  test("turns property keys, tool ids and column names into sentence case", () => {
    assert.equal(humanize("onlyEmpty"), "Only empty");
    assert.equal(humanize("max_results"), "Max results");
    assert.equal(humanize("find-records"), "Find records");
    assert.equal(humanize("skills/load"), "Skills load");
    assert.equal(humanize("deal_notes"), "Deal notes");
    assert.equal(humanize("dealNotes"), "Deal notes");
    assert.equal(humanize("  deal   notes "), "Deal notes");
  });

  test("a name with no words in it comes back as it is", () => {
    assert.equal(humanize(""), "");
    assert.equal(humanize("__"), "__");
  });
});
