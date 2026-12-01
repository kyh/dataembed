import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { PostgresConnection } from "@repo/contract/data-source/postgres-connection";

import type { ConnectionDraft } from "./connection-draft.ts";
import {
  draftOfPasted,
  draftOfSource,
  EMPTY_CONNECTION,
  routeOfHost,
  savePlan,
  testPlan,
} from "./connection-draft.ts";
import { parseConnectionString } from "./connection-string.ts";
import { failureQuestion } from "./failure-question.ts";
import { summarize } from "./summarize.ts";

const draft = (patch: Partial<ConnectionDraft>) =>
  ({
    ...EMPTY_CONNECTION,
    database: "crm",
    host: "db.example.com",
    name: "Production",
    password: "secret",
    username: "reader",
    ...patch,
  }) satisfies ConnectionDraft;

const CA = "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ==\n-----END CERTIFICATE-----";

const STORED_CONNECTION: PostgresConnection = {
  ca: CA,
  database: "crm",
  host: "db.example.com",
  port: 5432,
  sslMode: "verify-full",
  username: "reader",
};

const STORED: DataSource = {
  accessMode: "read_write",
  bridge: null,
  checkedAt: "2026-01-01T00:00:00.000Z",
  connection: STORED_CONNECTION,
  createdAt: "2026-01-01T00:00:00.000Z",
  health: { state: "ok" },
  id: "ds_1",
  introspectedAt: null,
  name: "Production",
  objectCount: 3,
  sample: null,
  schemas: ["public", "sales"],
  secretsSet: true,
};

const edited = (patch: Partial<ConnectionDraft>, source: DataSource = STORED) => ({
  ...draftOfSource(source),
  ...patch,
});

const MOVES = {
  ca: { ca: `${CA}\n${CA}` },
  database: { database: "crm_two" },
  host: { host: "db2.example.com" },
  port: { port: "6543" },
  sslMode: { sslMode: "disable" },
  username: { username: "writer" },
} satisfies Record<keyof PostgresConnection, Partial<ConnectionDraft>>;

const TEST_NEEDS = "Enter the password to test the changed details.";
const SAVE_NEEDS = "Enter the password to save the changed connection details or access.";
const UNREADABLE = "The saved password can't be read anymore: enter it again.";

const needs = (message: string) => ({ kind: "needsPassword", message });

const HIDDEN: DataSource = { ...STORED, connection: null };
const STORED_DETAILS = draftOfSource(STORED);
const UNREADABLE_SOURCE: DataSource = { ...STORED, health: { state: "credentials_unreadable" } };

const OFF_WITH_CA: DataSource = {
  ...STORED,
  connection: { ...STORED_CONNECTION, sslMode: "disable" },
};

const planned = (patch: Partial<ConnectionDraft>, source: DataSource = STORED) => {
  const value = edited(patch, source);

  return { save: savePlan(value, source), test: testPlan(value, source) };
};

const caOf = (patch: Partial<ConnectionDraft>) => {
  const plan = testPlan(draft(patch), null);

  return plan.kind === "testConnection" ? plan.input.connection.ca : plan;
};

describe("a new connection", () => {
  test("opened from a postgres:// link, starts with the fields the link names", () => {
    const opened = draftOfPasted(
      parseConnectionString("postgres://kim:s3cr%40t@db.example.com:6543/crm?sslmode=disable"),
    );

    assert.deepEqual(opened, {
      ...EMPTY_CONNECTION,
      database: "crm",
      host: "db.example.com",
      password: "s3cr@t",
      port: "6543",
      sslMode: "disable",
      username: "kim",
    });
    assert.deepEqual(draftOfPasted(parseConnectionString("not a connection")), EMPTY_CONNECTION);
  });

  test("is tested as the contract takes it: nested, trimmed, the port a number", () => {
    assert.deepEqual(
      testPlan(
        draft({
          database: " crm ",
          host: " db.example.com ",
          port: "6543",
          schemas: "public, sales,",
        }),
        null,
      ),
      {
        input: {
          accessMode: "read_write",
          bridge: null,
          connection: {
            ca: null,
            database: "crm",
            host: "db.example.com",
            password: "secret",
            port: 6543,
            sslMode: "verify-full",
            username: "reader",
          },
          schemas: ["public", "sales"],
        },
        kind: "testConnection",
      },
    );
  });

  test("puts what the contract refuses under the field that holds it", () => {
    assert.deepEqual(
      testPlan(
        draft({ database: "d".repeat(64), host: "db.example.com:5432", port: "70000" }),
        null,
      ),
      {
        errors: {
          database: "Enter the database name, at most 63 characters.",
          host: "Put the port in the port field, not the host",
          port: "The port is a number from 1 to 65535.",
        },
        kind: "invalid",
      },
    );
  });

  test("a port that isn't a number, and a blank user, are refused", () => {
    assert.deepEqual(testPlan(draft({ port: "abc", username: "  " }), null), {
      errors: {
        port: "The port is a number from 1 to 65535.",
        username: "Enter the user, at most 63 characters.",
      },
      kind: "invalid",
    });
  });

  test("a CA is sent under Verify, a blank one as none, and none at all when Off", () => {
    assert.equal(caOf({ ca: CA }), CA);
    assert.equal(caOf({ ca: "  \n " }), null);
    assert.equal(caOf({ ca: CA, sslMode: "disable" }), null);
    assert.deepEqual(caOf({ ca: "not a certificate" }), {
      errors: { ca: "Paste the CA as PEM: one or more -----BEGIN CERTIFICATE----- blocks." },
      kind: "invalid",
    });
  });

  test("a test needs no name; saving does, with the schemas", () => {
    assert.equal(testPlan(draft({ name: " " }), null).kind, "testConnection");
    assert.deepEqual(savePlan(draft({ name: " " }), null), {
      errors: { name: "Give the data source a name, at most 80 characters." },
      kind: "invalid",
    });
    assert.deepEqual(savePlan(draft({ schemas: " " }), null), {
      errors: {
        schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
      },
      kind: "invalid",
    });
    const saved = savePlan(draft({ name: " Production ", schemas: "public, sales" }), null);
    assert.equal(saved.kind, "connect");
    assert.equal(saved.kind === "connect" ? saved.input.name : null, "Production");
    assert.deepEqual(saved.kind === "connect" ? saved.input.schemas : null, ["public", "sales"]);
  });
});

describe("a stored connection", () => {
  test("unchanged but for spacing, it is tested and saved on the stored password", () => {
    const { save, test: tested } = planned({
      ca: `${CA}\n`,
      host: " db.example.com ",
      password: "",
      port: "05432",
      schemas: "public,sales",
    });

    assert.deepEqual(tested, { input: { dataSource: "ds_1" }, kind: "test" });
    assert.deepEqual(save, {
      input: { dataSource: "ds_1", name: "Production", schemas: ["public", "sales"] },
      kind: "update",
    });
  });

  test("a rename, or new schemas, saves without the password", () => {
    assert.deepEqual(planned({ name: " Renamed " }).save, {
      input: { dataSource: "ds_1", name: "Renamed", schemas: ["public", "sales"] },
      kind: "update",
    });
    const schemas = planned({ schemas: "public" });
    assert.deepEqual(schemas.save, {
      input: { dataSource: "ds_1", name: "Production", schemas: ["public"] },
      kind: "update",
    });
    assert.deepEqual(schemas.test, needs(TEST_NEEDS));
  });

  for (const [setting, move] of Object.entries(MOVES)) {
    test(`a new ${setting} needs the password to test and to save`, () => {
      const { save, test: tested } = planned(move);
      assert.deepEqual(tested, needs(TEST_NEEDS));
      assert.deepEqual(save, needs(SAVE_NEEDS));
    });
  }

  test("new access needs the password to test and to save", () => {
    const { save, test: tested } = planned({ accessMode: "schema_write" });
    assert.deepEqual(tested, needs(TEST_NEEDS));
    assert.deepEqual(save, needs(SAVE_NEEDS));
  });

  test("a typed password is never dropped, whether the endpoint moved or not", () => {
    for (const patch of [{}, MOVES.host]) {
      const { save, test: tested } = planned({ ...patch, password: "new secret" });
      assert.equal(tested.kind, "testConnection");
      assert.equal(
        tested.kind === "testConnection" ? tested.input.connection.password : null,
        "new secret",
      );
      assert.equal(save.kind, "updateConnection");

      if (save.kind === "updateConnection") {
        assert.deepEqual(Object.keys(save.input).toSorted(), [
          "accessMode",
          "bridge",
          "connection",
          "dataSource",
          "name",
          "schemas",
        ]);
        assert.equal(save.input.connection.password, "new secret");
      }
    }
  });

  test("a connection the server hides is never tested or saved on its password", () => {
    const { save, test: tested } = planned(STORED_DETAILS, HIDDEN);
    assert.deepEqual(tested, needs(TEST_NEEDS));
    assert.deepEqual(save, needs(SAVE_NEEDS));
  });

  test("an unreadable password must be typed again, to test or to save", () => {
    const { save, test: tested } = planned({}, UNREADABLE_SOURCE);
    assert.deepEqual(tested, needs(UNREADABLE));
    assert.deepEqual(save, needs(UNREADABLE));
  });

  test("an invalid field is said before the missing password", () => {
    const { save, test: tested } = planned({ host: "db.example.com:5432", username: "writer" });
    assert.equal(tested.kind, "invalid");
    assert.equal(save.kind, "invalid");
  });

  test("encryption Off with a stored CA, unchanged, is tested and saved on the stored password", () => {
    const { save, test: tested } = planned({}, OFF_WITH_CA);
    assert.deepEqual(tested, { input: { dataSource: "ds_1" }, kind: "test" });
    assert.equal(save.kind, "update");
  });
});

describe("failureQuestion", () => {
  test("names the failure and where the form points, never the user or password", () => {
    const question = failureQuestion(
      draft({ host: " db.example.com ", password: "hunter2", sslMode: "disable" }),
      { kind: "auth", message: "password authentication failed", ok: false },
    );

    assert.equal(
      question,
      [
        "Connecting a Postgres data source failed: The user or password was rejected.",
        "The error: password authentication failed",
        "Host db.example.com, port 5432, database crm, sslmode disable.",
        "What's likely wrong, and how do I fix it?",
      ].join("\n"),
    );
    assert.equal(question.includes("hunter2"), false);
    assert.equal(question.includes("reader"), false);
  });
});

describe("summarize", () => {
  test("says where the database is, or nothing when the server hides the connection", () => {
    assert.equal(summarize(STORED), "reader@db.example.com:5432/crm");
    assert.equal(summarize(HIDDEN), null);
  });
});

describe("a connection through a bridge", () => {
  test("names its bridge, and asks for one when none is picked", () => {
    const plan = testPlan(draft({ bridge: "bridge-1", route: "bridge" }), null);
    assert.equal(plan.kind === "testConnection" ? plan.input.bridge : "not tested", "bridge-1");
    assert.deepEqual(testPlan(draft({ bridge: "", route: "bridge" }), null), {
      errors: { bridge: "Pick the computer's bridge, or choose In the cloud." },
      kind: "invalid",
    });
    assert.equal(
      testPlan(draft({ bridge: "bridge-1", route: "direct" }), null).kind,
      "testConnection",
    );
  });

  test("moving a stored source onto a bridge needs no password: one typed goes to that computer to keep", () => {
    const moved = savePlan(
      { ...STORED_DETAILS, bridge: "bridge-1", password: "typed", route: "bridge" },
      STORED,
    );

    assert.equal(moved.kind, "updateConnection");
    assert.equal(
      moved.kind === "updateConnection" ? moved.input.connection.password : null,
      "typed",
    );

    const tested = testPlan({ ...STORED_DETAILS, bridge: "bridge-1", route: "bridge" }, STORED);
    assert.equal(tested.kind === "testConnection" ? tested.input.connection.password : null, "");
  });

  test("a pasted local URL is served from a computer, without TLS unless it asks; a cloud one goes direct", () => {
    const local = draftOfPasted({ database: "crm", host: "localhost", port: "54522" });
    assert.equal(local.route, "bridge");
    assert.equal(local.sslMode, "disable");

    const tailnet = draftOfPasted({ host: "db.tail1234.ts.net", sslMode: "verify-full" });
    assert.equal(tailnet.route, "bridge");
    assert.equal(tailnet.sslMode, "verify-full");

    const cloud = draftOfPasted({ host: "db.example.com" });
    assert.equal(cloud.route, "direct");
    assert.equal(cloud.sslMode, "verify-full");
    assert.equal(routeOfHost("postgres"), "bridge", "a bare service name is a network's own");
  });

  test("its summary says which computer it is on", () => {
    const bridged = {
      ...STORED,
      bridge: {
        id: "b1",
        name: "Kim's Mac",
        status: { lastSeenAt: null, state: "offline" as const },
      },
    };

    assert.equal(summarize(bridged), "reader@db.example.com:5432/crm on Kim's Mac");
  });
});
