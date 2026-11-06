import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { contract } from "@repo/contract";
import type { Access } from "@repo/contract/access";
import {
  DEFAULT_KEY_SCOPES,
  getAccess,
  isAdminScope,
  roleReaches,
  scopeInfo,
} from "@repo/contract/access";
import { walkProcedureContractsSync } from "@orpc/server";
import { z } from "zod";

/**
 * Every procedure's declared access, pinned: the table (path → callers, kind, role, scope, hints)
 * must equal the committed `access-table.json`, so changing who may call something — or adding a
 * procedure, or excluding one from agents — shows up as a change to that file in the same diff.
 * Plus the rules every declaration keeps.
 */

type WalkedProcedure = Parameters<Parameters<typeof walkProcedureContractsSync>[1]>[0];

interface Declared {
  access: Access | undefined;
  path: string;
  procedure: WalkedProcedure;
}

const declared: Declared[] = [];
walkProcedureContractsSync(contract, (procedure, path) => {
  declared.push({ access: getAccess(procedure), path: path.join("."), procedure });
});

const accessOf = ({ access, path }: Declared): Access => {
  assert.ok(access, `${path} declares no access`);
  return access;
};

/** The table as committed: everything but the exclusion's reason (checked below). */
const tableEntry = (access: Access) => {
  if (access.callers === "people") {
    const { reason: _reason, ...entry } = access;
    return entry;
  }
  return access;
};

const SECRET_FIELDS = new Set(["apiKey", "password", "secrets", "token"]);

/**
 * Admin-scope procedures any member may call: they act only on the caller's own membership or
 * grants (an admin's reach every grant), so the scope (granted only by an admin) is the guard,
 * not the role.
 */
const ACTS_ON_ONESELF = new Set(["workspace.leave", "connectedApps.list", "connectedApps.revoke"]);

/** An input's JSON Schema, as far as these checks read it: fields, unions, write-only marks. */
interface SchemaNode {
  anyOf: SchemaNode[];
  oneOf: SchemaNode[];
  properties: Record<string, SchemaNode>;
  writeOnly?: boolean;
}

const schemaNode: z.ZodType<SchemaNode> = z.lazy(() =>
  z.object({
    anyOf: z.array(schemaNode).default([]),
    oneOf: z.array(schemaNode).default([]),
    properties: z.record(z.string(), schemaNode).default({}),
    writeOnly: z.boolean().optional(),
  }),
);

interface InputField {
  name: string;
  writeOnly: boolean;
}

/**
 * A JSON Schema's fields by dotted path, nested objects and every option of a union (`oneOf`,
 * as a discriminated union is) included; a write-only field's insides aren't walked.
 */
const fieldsOf = (node: SchemaNode, prefix = ""): [string, InputField][] => [
  ...[...node.oneOf, ...node.anyOf].flatMap((option) => fieldsOf(option, prefix)),
  ...Object.entries(node.properties).flatMap(([name, inner]): [string, InputField][] => {
    const writeOnly = inner.writeOnly === true;
    const path = `${prefix}${name}`;
    return [[path, { name, writeOnly }], ...(writeOnly ? [] : fieldsOf(inner, `${path}.`))];
  }),
];

/** A procedure's input fields at any depth, by dotted path (once each across union options). */
const inputFields = ({ procedure }: Declared) =>
  new Map(
    (procedure["~orpc"].inputSchemas ?? []).flatMap((input) =>
      input instanceof z.ZodType
        ? fieldsOf(schemaNode.parse(z.toJSONSchema(input, { io: "input" })))
        : [],
    ),
  );

describe("the access table", () => {
  test("equals the committed access-table.json", () => {
    const table = Object.fromEntries(
      declared.map((entry) => [entry.path, tableEntry(accessOf(entry))]),
    );
    const committed: unknown = JSON.parse(
      readFileSync(new URL("access-table.json", import.meta.url), "utf-8"),
    );
    assert.deepEqual(
      table,
      committed,
      `Access changed. If that is intended, replace access-table.json with:\n${JSON.stringify(table, null, 2)}`,
    );
  });

  test("an exclusion says why; only people act outside a workspace", () => {
    for (const entry of declared) {
      const access = accessOf(entry);
      if (access.callers === "people") {
        assert.ok(access.reason.trim().length > 20, `${entry.path} gives no reason`);
        assert.equal(access.scope, null, entry.path);
      } else {
        assert.equal("workspace" in access, false, entry.path);
      }
    }
  });

  test("admin scopes are opt-in, and only admins reach what they guard", () => {
    for (const scope of DEFAULT_KEY_SCOPES) {
      assert.equal(isAdminScope(scope), false, scope);
    }
    for (const entry of declared) {
      const { role, scope } = accessOf(entry);
      if (scope !== null && isAdminScope(scope) && !ACTS_ON_ONESELF.has(entry.path)) {
        assert.ok(roleReaches(role, scopeInfo(scope).grantRole), entry.path);
      }
    }
  });

  test("secrets are write-only, and only credentials:manage takes them", () => {
    let secretInputs = 0;
    for (const entry of declared) {
      const { scope } = accessOf(entry);
      for (const [path, field] of inputFields(entry)) {
        if (SECRET_FIELDS.has(field.name)) {
          assert.equal(field.writeOnly, true, `${entry.path}: ${path} isn't writeOnly`);
        }
        if (field.writeOnly) {
          secretInputs += 1;
          assert.equal(scope, "credentials:manage", `${entry.path}: ${path}`);
        }
      }
    }
    // dataSources.create/testConnection/updateConnection (`connection.password`), ai.setApiKey,
    // plugins.setSecrets.
    assert.equal(secretInputs, 5);
  });
});
