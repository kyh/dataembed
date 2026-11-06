import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  connectableKinds,
  connectionInput,
  connectionOfStored,
  DATA_SOURCE_KIND_IDS,
  DATA_SOURCE_KINDS,
  dataSourceConnection,
  isConnectableKind,
  storedPartsOf,
} from "./kinds";
import { STORED_CONNECTIONS } from "./kinds/stored-connections.fixture";

describe("data-source kinds", () => {
  test("every declaration is listed under its own id", () => {
    assert.deepEqual(Object.keys(DATA_SOURCE_KINDS).toSorted(), [...DATA_SOURCE_KIND_IDS]);
    for (const id of DATA_SOURCE_KIND_IDS) {
      assert.equal(DATA_SOURCE_KINDS[id].id, id);
      assert.equal(DATA_SOURCE_KINDS[id].connection.shape.kind.value, id);
    }
  });

  test("the connectable kinds are exactly the members of connectionInput", () => {
    const connectable = connectableKinds().map((kind) => kind.id);
    assert.deepEqual(
      connectable,
      DATA_SOURCE_KIND_IDS.filter((id) => DATA_SOURCE_KINDS[id].connect !== null),
    );
    assert.deepEqual(
      connectionInput.options.map((option) => option.shape.kind.value).toSorted(),
      connectable.toSorted(),
    );
    assert.deepEqual(
      dataSourceConnection.options.map((option) => option.shape.kind.value).toSorted(),
      [...DATA_SOURCE_KIND_IDS],
    );
    assert.equal(isConnectableKind("managed"), false);
    assert.equal(isConnectableKind("postgres"), true);
  });

  test("every stored connection of the fixture still parses", () => {
    for (const id of DATA_SOURCE_KIND_IDS) {
      for (const stored of STORED_CONNECTIONS[id]) {
        assert.equal(connectionOfStored(id, stored).kind, id);
      }
    }
  });

  test("the stored parts keep neither the credentials nor the kind in the settings", () => {
    const input = connectionInput.parse({
      database: "crm",
      host: "db.example.com",
      kind: "postgres",
      password: "secret",
      username: "reader",
    });
    const { connection, credentials } = storedPartsOf(input);
    assert.deepEqual(connection, {
      ca: null,
      database: "crm",
      host: "db.example.com",
      port: 5432,
      sslMode: "verify-full",
      username: "reader",
    });
    assert.deepEqual(credentials, { password: "secret" });
    assert.deepEqual(connectionOfStored("postgres", connection), {
      ...connection,
      kind: "postgres",
    });
  });
});
