import assert from "node:assert/strict";
import { test } from "node:test";

import { sourceForms } from "./source-forms.ts";

const postgres = { id: "postgres", pluginId: "postgres-source", core: true };
const managed = { id: "cloud/managed", pluginId: "cloud", core: false };

test("connect offers enabled plugins, existing connections and pasted credentials stay with Postgres", () => {
  const forms = sourceForms([managed, postgres], ["cloud"]);
  assert.deepEqual(forms.choices, [managed, postgres]);
  assert.equal(forms.resolve(null), null);
  assert.equal(forms.resolve(managed.id), managed);
  assert.equal(forms.resolve("postgres"), postgres);
  assert.equal(sourceForms([managed], ["cloud"]).resolve("postgres"), null);
});

test("one available form opens directly and a disabled selection never silently changes provider", () => {
  const forms = sourceForms([managed, postgres], []);
  assert.deepEqual(forms.choices, [postgres]);
  assert.equal(forms.resolve(null), postgres);
  assert.equal(forms.resolve(managed.id), null);
});
