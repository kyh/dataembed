import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ColumnKind } from "../source";
import { pgColumnOf } from "./binding";
import {
  enumSourceType,
  isAllowedCast,
  isWritableType,
  pgTypeInfo,
  postgresTypeMap,
} from "./type-map";

const { attributeType, bindColumn } = postgresTypeMap;

const map = (name: string, kind: ColumnKind, sourceType = "text", isArray = false) =>
  attributeType({ isArray, kind, name, sourceType });

describe("pgTypeInfo", () => {
  test("maps builtin types to kinds and casts", () => {
    const cases = [
      ["text", "text", "text"],
      ["varchar", "text", "text"],
      ["bpchar", "text", "text"],
      ["int2", "number", "int2"],
      ["int4", "number", "int4"],
      ["int8", "number", "int8"],
      ["numeric", "number", "numeric"],
      ["float8", "number", "float8"],
      ["bool", "boolean", "bool"],
      ["date", "date", "date"],
      ["timestamp", "timestamp", "timestamp"],
      ["timestamptz", "timestamp", "timestamptz"],
      ["uuid", "uuid", "uuid"],
      ["json", "json", "json"],
      ["jsonb", "json", "jsonb"],
      ["inet", "other", "inet"],
      ["interval", "other", "interval"],
    ] as const;
    for (const [sourceType, kind, cast] of cases) {
      assert.deepEqual(pgTypeInfo(sourceType), { cast, kind }, sourceType);
    }
  });

  test("orders citext and name by their text", () => {
    for (const sourceType of ["citext", "name"]) {
      assert.deepEqual(pgTypeInfo(sourceType), { cast: "text", kind: "text", orderAsText: true });
    }
    const email = bindColumn({ isArray: false, name: "email", sourceType: "citext" });
    assert.deepEqual(email, {
      column: "email",
      isArray: false,
      kind: "text",
      sourceType: "citext",
    });
    assert.deepEqual(pgColumnOf(email), { ...email, cast: "text", orderAsText: true });
  });

  test("treats quoted qualified names as enums and anything else as other", () => {
    const stage = enumSourceType("public", 'deal "stage"');
    assert.equal(stage, '"public"."deal ""stage"""');
    assert.deepEqual(pgTypeInfo(stage), { cast: stage, kind: "enum" });
    assert.deepEqual(pgTypeInfo("public.geometry"), { cast: "text", kind: "other" });
    assert.deepEqual(pgTypeInfo("bytea"), { cast: "text", kind: "other" });
  });

  test("bindColumn rebuilds a binding from stored metadata; the cast comes from the type", () => {
    const tags = bindColumn({ isArray: true, name: "tags", sourceType: "text" });
    assert.deepEqual(tags, { column: "tags", isArray: true, kind: "text", sourceType: "text" });
    assert.deepEqual(pgColumnOf(tags), { ...tags, cast: "text", orderAsText: false });
  });
});

describe("casts and writability", () => {
  test("only allowlisted builtins and quoted names are allowed casts", () => {
    for (const cast of ["text", "int4", "timestamptz", '"public"."stage"']) {
      assert.equal(isAllowedCast(cast), true, cast);
    }
    for (const cast of [
      "text; DROP TABLE x",
      "public.stage",
      '"public".stage',
      '"a"."b" || 1',
      "",
    ]) {
      assert.equal(isAllowedCast(cast), false, cast);
    }
  });

  test("unknown types are read-only; known ones writable from text", () => {
    assert.equal(isWritableType("text"), true);
    assert.equal(isWritableType("inet"), true);
    assert.equal(isWritableType('"public"."stage"'), true);
    assert.equal(isWritableType("bytea"), false);
    assert.equal(isWritableType("public.geometry"), false);
  });
});

describe("attributeType", () => {
  test("uses name hints for text columns", () => {
    assert.equal(map("email", "text"), "email");
    assert.equal(map("workEmail", "text"), "email");
    assert.equal(map("contact_email_address", "text"), "email");
    assert.equal(map("phone_number", "text"), "phone");
    assert.equal(map("mobile", "text"), "phone");
    assert.equal(map("website", "text"), "url");
    assert.equal(map("homepageURL", "text"), "url");
    assert.equal(map("domain", "text"), "url");
    assert.equal(map("name", "text"), "text");
    assert.equal(map("emailed_at_label", "text"), "text");
  });

  test("suggests currency for money-like numeric columns only", () => {
    assert.equal(map("amount", "number", "numeric"), "currency");
    assert.equal(map("annual_revenue", "number", "numeric"), "currency");
    assert.equal(map("ARR", "number", "numeric"), "currency");
    assert.equal(map("amount", "number", "int4"), "number");
    assert.equal(map("employees", "number", "numeric"), "number");
  });

  test("maps the remaining kinds", () => {
    assert.equal(map("done", "boolean", "bool"), "checkbox");
    assert.equal(map("due", "date", "date"), "date");
    assert.equal(map("at", "timestamp", "timestamptz"), "timestamp");
    assert.equal(map("stage", "enum", '"s"."e"'), "select");
    assert.equal(map("meta", "json", "jsonb"), "json");
    assert.equal(map("id", "uuid", "uuid"), "text");
    assert.equal(map("ip", "other", "inet"), "text");
  });

  test("maps arrays: text and enum arrays are multi-selects, others json", () => {
    assert.equal(map("tags", "text", "text", true), "multi_select");
    assert.equal(map("stages", "enum", '"s"."e"', true), "multi_select");
    assert.equal(map("scores", "number", "int4", true), "json");
    assert.equal(map("ids", "uuid", "uuid", true), "json");
  });
});
