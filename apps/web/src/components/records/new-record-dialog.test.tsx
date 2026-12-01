import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { JsonValue } from "@repo/contract/value/value-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { buttonNamed, click, mount, settled, typeInto } from "@repo/ui/test/client-render";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { FieldInput } from "#/components/fields/field-input.tsx";

import { fieldsToAskOnCreate, NewRecordDialog } from "./new-record-dialog.tsx";
import { RecordsGridContext } from "./records-grid-context.tsx";

const COMPANIES = makeObject({ labelSingular: "Company" });

const NAME = makeField({ nullable: false, label: "Name", slug: "name" });

const mountDialog = async (
  t: TestContext,
  onCreate: (values: Record<string, JsonValue>) => void,
) => {
  const host = fakeHost();

  const page = await mount(
    <PluginHostContext value={{ ...host, components: { ...host.components, FieldInput } }}>
      <RecordsGridContext
        value={{
          fieldContext: {
            labelOf: () => "",
            object: COMPANIES,
            objects: new Map(),
            remember: () => {},
          },
        }}
      >
        <NewRecordDialog
          fields={[NAME]}
          object={COMPANIES}
          onClose={() => {}}
          onCreate={async (values) => {
            onCreate(values);

            await Promise.resolve();
          }}
        />
      </RecordsGridContext>
    </PluginHostContext>,
  );

  t.onTestFinished(page.unmount);
};

describe("a new record", () => {
  test("asks for every field its table takes no row without, hidden ones too", () => {
    const asked = fieldsToAskOnCreate([
      NAME,
      makeField({ hidden: true, nullable: false, slug: "region" }),
      makeField({ hasDefault: true, nullable: false, isPrimaryKey: true, slug: "id" }),
      makeField({ slug: "notes" }),
      makeField({
        nullable: false,
        slug: "created_by",
        writable: { create: false, update: false },
      }),
    ]);

    assert.deepEqual(
      asked.map((field) => field.slug),
      ["name", "region"],
    );
  });

  test("is added only once those fields are filled in", async (t) => {
    const created: Record<string, JsonValue>[] = [];
    await mountDialog(t, (values) => {
      created.push(values);
    });
    await click(buttonNamed("Add company"));
    assert.match(document.body.textContent ?? "", /Fill in Name first\./u);
    assert.deepEqual(created, []);

    const input = document.body.querySelector('input[aria-label="Name"]');
    assert.ok(input instanceof HTMLInputElement);
    await settled(() => {
      input.focus();
    });
    await settled(() => {
      typeInto(input, "Acme");
    });
    await settled(() => {
      input.blur();
    });
    await click(buttonNamed("Add company"));
    assert.deepEqual(created, [{ [NAME.id]: "Acme" }]);
  });
});
