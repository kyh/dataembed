import assert from "node:assert/strict";
import { describe, test } from "node:test";

import postgres from "postgres";

import { connectionKindOf } from "./errors";
import { toDataSourceError } from "./driver-error";

const withCode = (code: string) =>
  Object.assign(new Error(`failure ${code} at 10.0.0.5`), { code });

// A 42501 as the driver parses it: a field the server didn't send is absent.
const refused = (severity: Partial<Pick<postgres.PostgresError, "severity" | "severity_local">>) =>
  toDataSourceError(
    Object.assign(new postgres.PostgresError('permission denied for database "crm"'), {
      code: "42501",
      message: 'permission denied for database "crm"',
      ...severity,
    }),
  );

describe("toDataSourceError", () => {
  test("a socket's or the driver's failure is the connection's, by kind, in fixed words", () => {
    const cases = [
      ["ECONNREFUSED", "unreachable"],
      ["CONNECT_TIMEOUT", "timeout"],
      ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
    ] as const;
    for (const [code, kind] of cases) {
      const error = toDataSourceError(withCode(code));
      assert.equal(error.code, "connection", code);
      assert.equal(connectionKindOf(error), kind, code);
      assert.doesNotMatch(error.message, new RegExp(`${code}|10\\.0\\.0\\.5`, "u"));
    }
  });

  test("the driver's cancel at our deadline is a timeout, with no kind of connection failure", () => {
    const error = toDataSourceError(withCode("57014"));
    assert.equal(error.code, "timeout");
    assert.equal(connectionKindOf(error), null);
  });

  test("a session refused CONNECT is the connection's, though only S says FATAL (a pooler's relay)", () => {
    for (const severity of [
      { severity: "FATAL", severity_local: "FATAL" },
      { severity_local: "FATAL" },
    ]) {
      const error = refused(severity);
      assert.equal(error.code, "connection", JSON.stringify(severity));
      assert.equal(connectionKindOf(error), "permission", JSON.stringify(severity));
    }
    const statement = refused({ severity: "ERROR", severity_local: "ERROR" });
    assert.equal(statement.code, "permission");
    assert.equal(connectionKindOf(statement), null);
  });

  test("anything else is a rejected query, and never shows raw error text", () => {
    const causes = [
      new Error("password=hunter2 host=10.0.0.5"),
      withCode("SOMETHING_ELSE"),
      "password=hunter2",
    ];
    for (const cause of causes) {
      const error = toDataSourceError(cause);
      assert.equal(error.code, "query");
      assert.equal(connectionKindOf(error), null);
      assert.equal(error.message, "The database rejected the query.");
    }
  });
});
