import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  asciiSlug,
  countLabel,
  cutText,
  fieldLabel,
  firstLine,
  formatCount,
  humanize,
  listSome,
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

describe("cutText", () => {
  test("keeps the longest start that fits, without trailing spaces", () => {
    assert.equal(cutText("Acme", 4), "Acme");
    assert.equal(cutText("Acme  ", 10), "Acme");
    assert.equal(cutText("Acme Corp", 5), "Acme");
  });

  test("cuts between characters as a reader sees them", () => {
    assert.equal(cutText(`ab👩\u200D💻`, 4), "ab", "not half an emoji sequence");
    assert.equal(cutText("e\u0301e\u0301", 3), "e\u0301", "not a letter without its mark");
  });
});

describe("firstLine", () => {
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
    assert.equal(pluralize(1200, "record"), "1,200 records");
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

describe("asciiSlug", () => {
  test("keeps ASCII letters and digits, joined by the separator", () => {
    assert.equal(asciiSlug("  Sales & Ops!! ", "-"), "sales-ops");
    assert.equal(asciiSlug("Deal notes 2", "_"), "deal_notes_2");
  });

  test("drops every combining mark, not just the Latin ones", () => {
    assert.equal(asciiSlug("Café Ünited", "-"), "cafe-united");
    assert.equal(asciiSlug("a\u20DDb", "_"), "ab");
    assert.equal(asciiSlug("李明", "-"), "");
  });
});

describe("fieldLabel", () => {
  test("humanizes a key, spelling initialisms in capitals", () => {
    assert.equal(fieldLabel("recordIds"), "Record IDs");
    assert.equal(fieldLabel("api_key"), "API key");
    assert.equal(fieldLabel("imageUrl"), "Image URL");
    assert.equal(fieldLabel("onlyEmpty"), "Only empty");
  });

  test("an initialism is a whole word, by Unicode", () => {
    assert.equal(fieldLabel("idée"), "Idée");
    assert.equal(fieldLabel("identity"), "Identity");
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
