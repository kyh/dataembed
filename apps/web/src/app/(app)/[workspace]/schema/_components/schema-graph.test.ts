import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { diagramOf, layOut, TABLE_WIDTH, tableHeight } from "./schema-graph";

const companies = makeObject({ id: "o-companies" });

const people = makeObject({
  id: "o-people",
  labelPlural: "People",
  slug: "people",
  sourceTable: "people",
});

const notes = makeObject({
  id: "o-notes",
  labelPlural: "Notes",
  slug: "notes",
  sourceTable: "notes",
});

const DIAGRAM = {
  objects: [
    {
      attributes: [
        makeAttribute({ isPrimaryKey: true, objectId: "o-companies", position: 0, slug: "id" }),
        makeAttribute({ objectId: "o-companies", position: 1, slug: "name" }),
        makeAttribute({ drift: "missing", objectId: "o-companies", position: 2, slug: "gone" }),
      ],
      object: companies,
    },
    {
      attributes: [
        makeAttribute({ id: "p-id", isPrimaryKey: true, objectId: "o-people", slug: "id" }),
        makeAttribute({
          config: {
            reference: {
              columns: ["company"],
              targetColumns: ["id"],
              targetObjectId: "o-companies",
            },
          },
          id: "p-company",
          isArray: false,
          objectId: "o-people",
          position: 1,
          slug: "company",
          sourceType: "uuid",
        }),
        makeAttribute({
          config: {
            reference: { columns: ["manager"], targetColumns: ["id"], targetObjectId: "o-people" },
          },
          id: "p-manager",
          objectId: "o-people",
          position: 2,
          slug: "manager",
        }),
        makeAttribute({
          config: {
            reference: {
              columns: ["elsewhere"],
              targetColumns: ["id"],
              targetObjectId: "o-unknown",
            },
          },
          objectId: "o-people",
          position: 3,
          slug: "elsewhere",
        }),
      ],
      object: people,
    },
    { attributes: [], object: notes },
  ],
};

describe("the schema diagram's graph", () => {
  const { links, tables } = diagramOf(DIAGRAM);

  test("a box per object with its live fields, keys and references flagged", () => {
    assert.deepEqual(
      tables.map((table) => [table.label, table.fields.map((field) => field.column)]),
      [
        ["Companies", ["id", "name"]],
        ["People", ["id", "company", "manager", "elsewhere"]],
        ["Notes", []],
      ],
    );

    const [, peopleBox] = tables;
    assert.deepEqual(
      peopleBox?.fields.map(({ isKey, isReference, type }) => [isKey, isReference, type]),
      [
        [true, false, "text"],
        [false, true, "uuid"],
        [false, true, "text"],
        [false, true, "text"],
      ],
    );
    assert.equal(peopleBox?.table, "ws_test.people");
  });

  test("a link per reference to an object in the diagram, at the key field it points to", () => {
    assert.deepEqual(links, [
      {
        id: "o-people:p-company",
        source: "o-people",
        sourceField: "p-company",
        target: "o-companies",
        targetField: "attr-id",
      },
      {
        id: "o-people:p-manager",
        source: "o-people",
        sourceField: "p-manager",
        target: "o-people",
        targetField: "p-id",
      },
    ]);
  });

  test("a field a reference points at takes the link, key or not", () => {
    const byName = makeAttribute({
      config: {
        reference: { columns: ["company"], targetColumns: ["name"], targetObjectId: "o-companies" },
      },
      id: "p-by-name",
      objectId: "o-people",
      slug: "company",
    });

    const unique = diagramOf({
      objects: [
        {
          attributes: [
            makeAttribute({ isPrimaryKey: true, objectId: "o-companies", slug: "id" }),
            makeAttribute({ id: "c-name", objectId: "o-companies", position: 1, slug: "name" }),
          ],
          object: companies,
        },
        { attributes: [byName], object: people },
      ],
    });

    assert.deepEqual(
      unique.tables[0]?.fields.map(({ column, isTarget }) => [column, isTarget]),
      [
        ["id", false],
        ["name", true],
      ],
    );
    assert.equal(unique.links[0]?.targetField, "c-name");
  });

  test("lays a referencing table out before the one it points at, none overlapping", () => {
    const positions = layOut(tables, links);
    const at = (id: string) => positions.get(id) ?? { x: Number.NaN, y: Number.NaN };

    assert.ok(at("o-people").x + TABLE_WIDTH <= at("o-companies").x, "people before companies");

    const boxes = tables.map((table) => ({ ...at(table.id), height: tableHeight(table) }));

    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const apart =
          a.x + TABLE_WIDTH <= b.x ||
          b.x + TABLE_WIDTH <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y;

        assert.ok(apart, JSON.stringify([a, b]));
      }
    }
  });
});
