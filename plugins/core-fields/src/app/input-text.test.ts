import assert from "node:assert/strict";
import { test } from "node:test";

import { toInputText, valueToCommit } from "./input-text";

// A timestamp's text is in the viewer's zone, so pin it (each test file runs in its own process).
process.env.TZ = "America/Los_Angeles";

test("saves a number typed into a number field", () => {
  assert.equal(valueToCommit("number", " 4200.5 ", "4200"), 4200.5);
  assert.equal(valueToCommit("number", "-3", ""), -3);
});

test("keeps the saved number when the text isn't one", () => {
  for (const typo of ["1e", "-", "4,2", "abc", "Infinity", "0x10"]) {
    assert.equal(valueToCommit("number", typo, "4200"), undefined, typo);
  }
});

test("saves a number a double can't hold as the text typed, so no digit is lost", () => {
  for (const digits of [
    "12345678901234567891",
    "-12345678901234567891",
    "1234567890.123456789",
    "0.1234567890123456789",
    "1.234567890123456789e5",
    "9".repeat(150),
    "1e400",
    "1e-400",
    "1.23456789012345e-320",
  ]) {
    assert.equal(valueToCommit("number", ` ${digits} `, "1"), digits);
  }
});

test("saves a number a double holds as a number, however it was typed", () => {
  assert.equal(valueToCommit("number", "1.50", "1"), 1.5);
  assert.equal(valueToCommit("number", "123456789012345", "1"), 123_456_789_012_345);
  assert.equal(valueToCommit("number", "1234567890123456", "1"), 1_234_567_890_123_456);
  assert.equal(valueToCommit("number", "0.30000000000000004", "1"), 0.1 + 0.2);
  assert.equal(valueToCommit("number", "0.000000000000000000123", "1"), 1.23e-19);
  assert.equal(valueToCommit("number", "1.5000000000000000000", "1"), 1.5);
  assert.equal(valueToCommit("number", "1000000000000000000000", "1"), 1e21);
  assert.equal(valueToCommit("number", "1e21", "1"), 1e21);
});

test("keeps the saved number when the text writes that number another way", () => {
  assert.equal(valueToCommit("number", "1.50", "1.5"), undefined);
  assert.equal(valueToCommit("number", "1000000000000000000000", "1e+21"), undefined);
  assert.equal(
    valueToCommit("number", "1234567890123456", toInputText("number", "1234567890123456.0")),
    undefined,
  );
  assert.equal(valueToCommit("number", "9007199254740993", "9007199254740992"), "9007199254740993");
});

test("clears a field emptied on purpose", () => {
  assert.equal(valueToCommit("number", "", "4200"), null);
  assert.equal(valueToCommit("text", "  ", "Acme"), null);
});

test("saves nothing when the text didn't change", () => {
  assert.equal(valueToCommit("text", "Acme", "Acme"), undefined);
  assert.equal(valueToCommit("number", "4200", toInputText("number", 4200)), undefined);
});

test("keeps text as typed and trims the others", () => {
  assert.equal(valueToCommit("text", " Acme ", ""), " Acme ");
  assert.equal(valueToCommit("email", " a@b.co ", ""), "a@b.co");
});

test("edits a JSON field as indented JSON and keeps it when the text isn't JSON", () => {
  const initial = toInputText("json", { plan: "pro", tags: ["a"] });
  assert.equal(initial, '{\n  "plan": "pro",\n  "tags": [\n    "a"\n  ]\n}');
  assert.deepEqual(valueToCommit("json", '{"plan": "team"}', initial), { plan: "team" });
  assert.equal(valueToCommit("json", '"text"', initial), "text");
  assert.equal(valueToCommit("json", "{plan: team", initial), undefined);
  assert.equal(valueToCommit("json", "", initial), null);
  assert.equal(toInputText("json", null), "");
});

test("reads and writes a timestamp in the viewer's zone", () => {
  assert.equal(toInputText("datetime-local", "2026-03-10T18:30:00.000Z"), "2026-03-10T11:30");
  assert.equal(
    valueToCommit("datetime-local", "2026-03-10T11:45", "2026-03-10T11:30"),
    "2026-03-10T18:45:00.000Z",
  );
});

test("keeps the saved date when the input is left part-typed, and clears an emptied one", () => {
  assert.equal(valueToCommit("date", "", "2025-01-31", true), undefined);
  assert.equal(valueToCommit("datetime-local", "", "2025-01-31T09:30", true), undefined);
  assert.equal(valueToCommit("date", "", "2025-01-31"), null);
  assert.equal(valueToCommit("datetime-local", "", "2025-01-31T09:30"), null);
});

test("a date's input shows the calendar day alone", () => {
  assert.equal(toInputText("date", "2026-03-10"), "2026-03-10");
  assert.equal(toInputText("date", "2026-03-10T00:00:00Z"), "2026-03-10");
});
