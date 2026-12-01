import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  agentCatalog,
  agentToolAt,
  agentToolNamed,
  callSubject,
  callTitle,
  excludedOperations,
  LISTED_PROCEDURES,
  maskWriteOnly,
  ownInputOf,
  procedureAt,
  SUBJECT_KEYS,
  WRITE_ONLY_MASK,
} from "./agent-catalog.ts";
import { procedureNameOf } from "./procedure-path.ts";

const toolNamed = (name: string) => {
  const tool = agentToolNamed(name);
  assert.ok(tool, name);

  return tool;
};

describe("agent catalog", () => {
  test("no tool takes the workspace: a call acts in its credential's", () => {
    for (const tool of agentCatalog()) {
      assert.equal("workspace" in ownInputOf(procedureAt(tool.path)).shape, false, tool.name);
    }
  });

  test("a tool is found by its name and by its procedure's, and only a tool is", () => {
    for (const tool of agentCatalog()) {
      assert.equal(agentToolNamed(tool.name), tool);
      assert.equal(agentToolAt(procedureNameOf(tool.path)), tool, tool.name);
    }

    for (const operation of excludedOperations()) {
      assert.equal(agentToolAt(procedureNameOf(operation.path)), undefined);
    }

    assert.equal(agentToolAt("records_list"), undefined);
  });

  test("every listed procedure is an agent tool, and only those are listed", () => {
    for (const procedure of LISTED_PROCEDURES) {
      assert.equal(agentToolAt(procedure)?.listed, true, procedure);
    }

    assert.equal(agentCatalog().filter((tool) => tool.listed).length, LISTED_PROCEDURES.size);
  });

  test("no subject key is ever a secret", () => {
    const subjects: ReadonlySet<string> = new Set(SUBJECT_KEYS);

    for (const tool of agentCatalog()) {
      for (const path of tool.writeOnly) {
        assert.equal(subjects.has(path), false, `${tool.name}: ${path}`);
      }
    }
  });

  test("the connection tools' password, inside the connection, is write-only", () => {
    for (const name of [
      "data_sources_connect",
      "data_sources_test_connection",
      "data_sources_update_connection",
    ]) {
      assert.deepEqual(toolNamed(name).writeOnly, ["connection.password"], name);
    }
  });

  test("a map of any JSON is free-form, wherever it sits, and nothing else is", () => {
    assert.deepEqual(toolNamed("records_update").freeForm, ["records.values"]);
    assert.deepEqual(toolNamed("plugins_update_settings").freeForm, ["settings"]);
    assert.deepEqual(toolNamed("actions_run").freeForm, ["input"]);
    assert.deepEqual(toolNamed("views_update").freeForm, ["options"]);
    assert.deepEqual(toolNamed("fields_update").freeForm, []);
    assert.deepEqual(toolNamed("workspaces_set_name").freeForm, []);
  });

  test("masking hides the connection's password and nothing else", () => {
    const shown = maskWriteOnly(toolNamed("data_sources_connect"), {
      connection: {
        host: "db.example.com",
        password: "hunter2",
        sslMode: "disable",
      },
      name: "Production",
    });

    assert.deepEqual(shown, {
      connection: {
        host: "db.example.com",
        password: WRITE_ONLY_MASK,
        sslMode: "disable",
      },
      name: "Production",
    });
  });

  test("a layout change reads as its page and its count of changes; a reorder as its count", () => {
    assert.equal(
      callTitle(toolNamed("layouts_update"), {
        object: "companies",
        ops: [
          { id: "core-record/related", op: "hide" },
          { id: "core-record/activity", op: "move", place: "record.side" },
        ],
        surface: "record",
      }),
      "Update a page layout: record · companies · 2 changes",
    );
    assert.equal(
      callTitle(toolNamed("objects_reorder"), { objects: ["deals", "people"] }),
      "Reorder objects: 2 objects",
    );
    assert.equal(
      callSubject({ object: "deals", views: ["Pipeline", "All deals", "Mine"] }),
      "deals · 3 views",
    );
    assert.equal(
      callTitle(toolNamed("plugins_create"), {
        manifest: { id: "ws-pipeline", name: "Pipeline", panels: [{ id: "a" }, { id: "b" }] },
      }),
      "Build a plugin: Pipeline · 2 sections",
    );
  });

  test("a batch of one record names it; a larger batch, or one without ids, counts", () => {
    assert.equal(
      callSubject({ object: "deals", records: [{ recordId: "18", values: { stage: "won" } }] }),
      "deals · 18",
    );
    assert.equal(
      callSubject({
        object: "deals",
        records: [
          { recordId: "18", values: { stage: "won" } },
          { recordId: "19", values: { stage: "lost" } },
        ],
      }),
      "deals · 2 records",
    );
    assert.equal(
      callSubject({ object: "deals", records: [{ values: { name: "Acme" } }] }),
      "deals · 1 record",
    );
  });
});
