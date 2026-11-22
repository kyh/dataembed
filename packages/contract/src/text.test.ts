import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  asciiSlug,
  countLabel,
  cutText,
  keyLabel,
  firstLine,
  formatCount,
  humanize,
  isUuid,
  listSome,
  pluralize,
  pluralNoun,
  singularNoun,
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

  test("pluralNoun spells English plurals, not just an added s", () => {
    assert.equal(pluralNoun(2, "entry"), "entries");
    assert.equal(pluralNoun(2, "status"), "statuses");
    assert.equal(pluralNoun(2, "person"), "people");
  });
});

describe("singularNoun", () => {
  test("takes a table's plural label to its singular", () => {
    assert.equal(singularNoun("Companies"), "Company");
    assert.equal(singularNoun("Deals"), "Deal");
    assert.equal(singularNoun("Addresses"), "Address");
    assert.equal(singularNoun("Boxes"), "Box");
    assert.equal(singularNoun("Status"), "Status");
    assert.equal(singularNoun("Statuses"), "Status");
    assert.equal(singularNoun("Constructors"), "Constructor");
    assert.equal(singularNoun("Movies"), "Movie");
    assert.equal(singularNoun("Series"), "Series");
    assert.equal(singularNoun("Analyses"), "Analysis");
  });

  test("knows irregular plurals, in the label's case", () => {
    assert.equal(singularNoun("People"), "Person");
    assert.equal(singularNoun("people"), "person");
    assert.equal(singularNoun("Children"), "Child");
    assert.equal(singularNoun("Women"), "Woman");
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
  test("marks an estimate as about and a capped count as at least", () => {
    assert.equal(countLabel({ count: 1204, kind: "exact" }), "1,204");
    assert.equal(countLabel({ count: 1204, kind: "estimate" }), "~1,204");
    assert.equal(countLabel({ count: 10_000, kind: "at_least" }), "10,000+");
  });
});

describe("asciiSlug", () => {
  test("keeps ASCII letters and digits, joined by the separator", () => {
    assert.equal(asciiSlug("  Sales & Ops!! ", "-"), "sales-ops");
    assert.equal(asciiSlug("Deal notes 2", "_"), "deal_notes_2");
    assert.equal(asciiSlug("Ada Lovelace's workspace", "-"), "ada-lovelace-s-workspace");
  });

  test("every ASCII symbol separates words, with no English read into it", () => {
    for (const symbol of " !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~") {
      assert.equal(asciiSlug(`a${symbol}b`, "-"), "a-b", symbol);
      assert.equal(asciiSlug(`a${symbol}s`, "_"), "a_s", symbol);
    }
  });

  test("spells other scripts in Latin letters, where it can", () => {
    assert.equal(asciiSlug("Café Ünited", "-"), "cafe-uenited");
    assert.equal(asciiSlug("Cafe\u0301", "-"), "cafe");
    assert.equal(asciiSlug("я люблю единорогов", "-"), "ya-lyublyu-edinorogov");
    assert.equal(asciiSlug("Straße", "_"), "strasse");
    assert.equal(asciiSlug("李明", "-"), "");
  });

  test("reads fullwidth letters and ligatures as the letters they are", () => {
    assert.equal(asciiSlug("Ｓａｌｅｓ", "-"), "sales");
    assert.equal(asciiSlug("ﬁle", "_"), "file");
  });
});

describe("keyLabel", () => {
  test("humanizes a key, spelling initialisms in capitals", () => {
    assert.equal(keyLabel("recordIds"), "Record IDs");
    assert.equal(keyLabel("api_key"), "API key");
    assert.equal(keyLabel("imageUrl"), "Image URL");
    assert.equal(keyLabel("onlyEmpty"), "Only empty");

    const labels = {
      apiKeyId: "API key ID",
      ca: "CA",
      ca_id: "CA ID",
      id: "ID",
      pluginId: "Plugin ID",
      sslMode: "SSL mode",
      url_ids: "URL IDs",
    };

    for (const [key, label] of Object.entries(labels)) {
      assert.equal(keyLabel(key), label);
    }
  });

  test("an initialism is a whole word, by Unicode", () => {
    assert.equal(keyLabel("idée"), "Idée");
    assert.equal(keyLabel("identity"), "Identity");

    for (const word of ["Caña", "Urlé", "Apiño", "Sslé", "Éid", "Ide\u0301e", "Id\u0301"]) {
      assert.equal(keyLabel(word), word);
    }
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

describe("isUuid", () => {
  test("tells an id from a slug or a name", () => {
    assert.equal(isUuid("00000000-0000-4000-8000-000000000001"), true);
    assert.equal(isUuid("people"), false);
    assert.equal(isUuid("Production CRM"), false);
  });
});
