import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  agentCatalog,
  agentToolNamed,
  maskWriteOnly,
  SUBJECT_FIELDS,
  WRITE_ONLY_MASK,
} from "./agent-catalog";

const toolNamed = (name: string) => {
  const tool = agentToolNamed(name);
  assert.ok(tool, name);
  return tool;
};

describe("agent catalog", () => {
  test("no subject field is ever a secret", () => {
    const subjects: ReadonlySet<string> = new Set(SUBJECT_FIELDS);
    for (const tool of agentCatalog()) {
      for (const path of tool.writeOnly) {
        assert.equal(subjects.has(path), false, `${tool.name}: ${path}`);
      }
    }
  });

  test("the connection tools' password, inside the connection's union, is write-only", () => {
    for (const name of [
      "data_sources_create",
      "data_sources_test_connection",
      "data_sources_update_connection",
    ]) {
      assert.deepEqual(toolNamed(name).writeOnly, ["connection.password"], name);
    }
  });

  test("masking hides the connection's password and nothing else", () => {
    const shown = maskWriteOnly(toolNamed("data_sources_create"), {
      connection: {
        host: "db.example.com",
        kind: "postgres",
        password: "hunter2",
        sslMode: "disable",
      },
      name: "Production",
    });
    assert.deepEqual(shown, {
      connection: {
        host: "db.example.com",
        kind: "postgres",
        password: WRITE_ONLY_MASK,
        sslMode: "disable",
      },
      name: "Production",
    });
  });
});
