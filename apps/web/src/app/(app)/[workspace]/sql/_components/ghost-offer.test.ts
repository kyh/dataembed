import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  askedBefore,
  ghostOfReply,
  needsLeadingSpace,
  offerTypedAlong,
  POSTGRES_WORDS,
  withinStatement,
} from "./ghost-offer.ts";

const NAMES = new Set(["DEALS", "NAME", "AMOUNT", "FROMAGE"]);

const isWord = (word: string) =>
  POSTGRES_WORDS.has(word.toUpperCase()) || NAMES.has(word.toUpperCase());

const space = (before: string, reply: string, explicit = false) =>
  needsLeadingSpace(before, reply, { explicit, isWord });

const shown = (reply: string, before: string, after = "") =>
  ghostOfReply(reply, { after, before, explicit: false, isWord });

describe("ghost text", () => {
  test("an offer stays while what's typed matches it, and goes once it departs", () => {
    const offer = { after: "", at: 14, before: "SELECT * FROM ", text: "deals LIMIT 10" };

    assert.equal(offerTypedAlong(offer, "SELECT * FROM de", ""), "als LIMIT 10");
    assert.equal(offerTypedAlong(offer, "SELECT * FROM deals LIMIT 1", ""), "0");
    assert.equal(offerTypedAlong(offer, "SELECT * FROM deals LIMIT 10", ""), null, "all typed");
    assert.equal(offerTypedAlong(offer, "SELECT * FROM dx", ""), null);
    assert.equal(offerTypedAlong(offer, "SELECT * FROM", ""), null, "a character deleted");
    assert.equal(offerTypedAlong(offer, "SELECT * FROM de", "\nmore"), null, "text after changed");
  });

  test("a bracket the editor closed for the person counts as typed", () => {
    const offer = { after: "", at: 13, before: "SELECT count", text: "(*) FROM deals" };

    assert.equal(offerTypedAlong(offer, "SELECT count(", ")"), "*");
    assert.equal(offerTypedAlong(offer, "SELECT count(*", ")"), null);
  });

  test("a reply is cut at the end of the caret's statement, and at a blank line", () => {
    assert.equal(withinStatement("SELECT * FROM ", "deals;\nSELECT 2;"), "deals;");
    assert.equal(withinStatement("SELECT 'a;b' ", "FROM deals; DROP"), "FROM deals;");
    assert.equal(withinStatement("SELECT * ", "FROM deals\n\nSELECT 2"), "FROM deals");
    assert.equal(withinStatement("SELECT *\n", "\nFROM deals"), "FROM deals", "on a blank line");
    assert.equal(
      withinStatement("SELECT * ", "FROM deals\nWHERE amount > "),
      "FROM deals\nWHERE amount > ",
    );
  });

  test("a space goes between two words only where they wouldn't make one", () => {
    assert.equal(space("SELECT", "1"), true, "after a keyword");
    assert.equal(space("SELECT * FROM", "deals"), true);
    assert.equal(space("SEL", "ECT *"), false, "finishing a keyword");
    assert.equal(space("SELECT * FROM de", "als"), false, "finishing a table's name");
    assert.equal(space("SELECT from", "age"), false, "a column that starts with a keyword");
    assert.equal(space("SELECT ", "name"), false, "a space is there");
    assert.equal(space("SELECT count", "(*)"), false, "no word follows");
    assert.equal(space("SELECT x", "yz"), false, "an unknown word goes on");
    assert.equal(space("SELECT", "*", true), true, "asked for at the caret");
    assert.equal(space("SELECT", " *", true), false);
  });

  test("an explicit ask reads a word before the caret as ended", () => {
    assert.equal(askedBefore("SELECT", true), "SELECT ");
    assert.equal(askedBefore("SELECT", false), "SELECT");
    assert.equal(askedBefore("SELECT (", true), "SELECT (");
  });

  test("what shows leaves out what the line already has after the caret, and nothing is nothing", () => {
    assert.equal(shown("id)", "SELECT count(", ")"), "id");
    assert.equal(shown("1", "SELECT"), " 1");
    assert.equal(shown("  \n", "SELECT "), null);
    assert.equal(shown("deals; SELECT 2", "SELECT * FROM "), "deals;");
  });
});
