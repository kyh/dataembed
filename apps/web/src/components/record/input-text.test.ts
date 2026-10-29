import assert from "node:assert/strict";
import { test } from "node:test";

import { inputKindOf, toInputText, valueToCommit } from "./input-text";

// A timestamp's text is in the viewer's zone, so pin it (each test file runs in its own process).
process.env.TZ = "America/Los_Angeles";

test("saves a number typed into a number field", () => {
  const kind = inputKindOf("currency");
  assert.equal(kind, "number");
  assert.equal(valueToCommit(kind, " 4200.5 ", "4200"), 4200.5);
  assert.equal(valueToCommit(kind, "-3", ""), -3);
});

test("keeps the saved number when the text isn't one", () => {
  for (const typo of ["1e", "-", "4,2", "abc", "Infinity"]) {
    assert.equal(valueToCommit("number", typo, "4200"), undefined, typo);
  }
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
  const kind = inputKindOf("json");
  const initial = toInputText(kind, { plan: "pro", tags: ["a"] });
  assert.equal(initial, '{\n  "plan": "pro",\n  "tags": [\n    "a"\n  ]\n}');
  assert.deepEqual(valueToCommit(kind, '{"plan": "team"}', initial), { plan: "team" });
  assert.equal(valueToCommit(kind, '"text"', initial), "text");
  assert.equal(valueToCommit(kind, "{plan: team", initial), undefined);
  assert.equal(valueToCommit(kind, "", initial), null);
  assert.equal(toInputText(kind, null), "");
});

test("reads and writes a timestamp in the viewer's zone", () => {
  assert.equal(toInputText("datetime-local", "2026-03-10T18:30:00.000Z"), "2026-03-10T11:30");
  assert.equal(
    valueToCommit("datetime-local", "2026-03-10T11:45", "2026-03-10T11:30"),
    "2026-03-10T18:45:00.000Z",
  );
});
