import { buttonNamed, click, mount, settled, typeInto } from "@/test/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { FieldInput } from "@/components/fields/field-input";

import { fieldsToAskOnCreate, NewRecordDialog } from "./new-record-dialog";
import { RecordsGridProvider } from "./records-context";

const COMPANIES = makeObject({ labelSingular: "Company" });

const NAME = makeAttribute({ isNullable: false, label: "Name", slug: "name" });

const mountDialog = async (
  t: TestContext,
  onCreate: (values: Record<string, JsonValue>) => void,
) => {
  const host = fakeHost();

  const page = await mount(
    <PluginHostContext value={{ ...host, components: { ...host.components, FieldInput } }}>
      <RecordsGridProvider
        value={{
          fieldContext: {
            labelOf: () => "",
            object: COMPANIES,
            objects: new Map(),
            remember: () => null,
          },
        }}
      >
        <NewRecordDialog
          fields={[NAME]}
          object={COMPANIES}
          onClose={() => null}
          onCreate={(values) => {
            onCreate(values);

            return Promise.resolve();
          }}
        />
      </RecordsGridProvider>
    </PluginHostContext>,
  );

  t.after(page.unmount);
};

describe("a new record", () => {
  test("asks for every field its table takes no row without, hidden ones too", () => {
    const asked = fieldsToAskOnCreate([
      NAME,
      makeAttribute({ isHidden: true, isNullable: false, slug: "region" }),
      makeAttribute({ hasDefault: true, isNullable: false, isPrimaryKey: true, slug: "id" }),
      makeAttribute({ slug: "notes" }),
      makeAttribute({
        isNullable: false,
        slug: "created_by",
        writable: { create: false, update: false },
      }),
    ]);

    assert.deepEqual(
      asked.map((attribute) => attribute.slug),
      ["name", "region"],
    );
  });

  test("is added only once those fields are filled in", async (t) => {
    const created: Record<string, JsonValue>[] = [];
    await mountDialog(t, (values) => created.push(values));
    await click(buttonNamed("Add company"));
    assert.match(document.body.textContent ?? "", /Fill in Name first\./u);
    assert.deepEqual(created, []);

    const input = document.body.querySelector('input[aria-label="Name"]');
    assert.ok(input instanceof HTMLInputElement);
    await settled(() => input.focus());
    await settled(() => typeInto(input, "Acme"));
    await settled(() => input.blur());
    await click(buttonNamed("Add company"));
    assert.deepEqual(created, [{ [NAME.id]: "Acme" }]);
  });
});
