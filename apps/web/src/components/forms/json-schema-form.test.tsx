import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { JsonObject } from "@repo/contract/value/value-schema";
import { buttonNamed, click, mount, settled, typeInto } from "@repo/ui/test/client-render";
import { describe, test } from "vitest";

import { JsonSchemaForm } from "./json-schema-form.tsx";

const SCHEMA: JsonObject = {
  properties: {
    limit: { maximum: 10, minimum: 1, type: "integer" },
    query: { minLength: 3, type: "string" },
  },
  required: ["query"],
  type: "object",
};

const mountForm = async (values?: JsonObject) => {
  const submitted: JsonObject[] = [];

  const { container } = await mount(
    <JsonSchemaForm
      schema={SCHEMA}
      submitLabel="Save"
      values={values}
      onSubmit={(changes) => {
        submitted.push(changes);
      }}
    />,
  );

  document.body.replaceChildren(container);

  const input = (name: string) => {
    const found = container.querySelector(`input[name="${name}"]`);
    assert.ok(found instanceof HTMLInputElement, `the ${name} input`);

    return found;
  };

  const button = (name: string) => buttonNamed(name, container);

  const errors = () =>
    [...container.querySelectorAll('[data-slot="field-error"]')].map((error) => error.textContent);

  return { button, errors, input, submitted };
};

describe("JsonSchemaForm", () => {
  test("says what's wrong once submitted, in the field's words, and submits once it's right", async () => {
    const form = await mountForm();
    assert.deepEqual(form.errors(), []);

    await click(form.button("Save"));
    assert.deepEqual(form.submitted, []);
    assert.deepEqual(form.errors(), ["Query is required."]);

    await settled(() => {
      typeInto(form.input("query"), "ab");
    });
    assert.deepEqual(form.errors(), ["Query needs at least 3 characters."]);
    await settled(() => {
      typeInto(form.input("query"), "acme");
    });
    await settled(() => {
      typeInto(form.input("limit"), "2.5");
    });
    assert.deepEqual(form.errors(), ["Limit must be a whole number."]);
    await settled(() => {
      typeInto(form.input("limit"), "4");
    });
    assert.deepEqual(form.errors(), []);

    await click(form.button("Save"));
    assert.deepEqual(form.submitted, [{ limit: 4, query: "acme" }]);
  });

  test("submits only what changed from the stored values, and Discard puts them back", async () => {
    const form = await mountForm({ limit: 3, query: "acme" });
    assert.equal(form.button("Save")?.disabled, true);

    await settled(() => {
      typeInto(form.input("limit"), "");
    });
    assert.equal(form.button("Save")?.disabled, false);
    await click(form.button("Discard"));
    assert.equal(form.input("limit").value, "3");
    assert.equal(form.button("Save")?.disabled, true);

    await settled(() => {
      typeInto(form.input("query"), "globex");
    });
    await settled(() => {
      typeInto(form.input("query"), "acme");
    });
    assert.equal(form.button("Save")?.disabled, true);

    await settled(() => {
      typeInto(form.input("limit"), "");
    });
    await click(form.button("Save"));
    assert.deepEqual(form.submitted, [{ limit: null }]);
  });
});
