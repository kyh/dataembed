import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseConnectionString } from "./connection-string.ts";

const FULL = {
  database: "crm",
  host: "db.example.com",
  password: "secret",
  port: "6543",
  username: "reader",
};

describe("a URL", () => {
  test("fills every field it names, under either scheme", () => {
    for (const scheme of ["postgres", "postgresql", "POSTGRES"]) {
      assert.deepEqual(
        parseConnectionString(`${scheme}://reader:secret@db.example.com:6543/crm`),
        FULL,
      );
    }
  });

  test("decodes a percent-encoded user, password and database", () => {
    assert.deepEqual(
      parseConnectionString("postgres://read%40er:p%40ss%3Aw%2Ford%23%25@db.example.com/my%20db"),
      {
        database: "my db",
        host: "db.example.com",
        password: "p@ss:w/ord#%",
        username: "read@er",
      },
    );
  });

  test("keeps a password that isn't valid percent-encoding as written", () => {
    assert.equal(parseConnectionString("postgres://u:100%zz@db/crm")?.password, "100%zz");
  });

  test("an @ in the password, left unencoded, still ends at the last @", () => {
    assert.equal(parseConnectionString("postgres://u:p@ss@db/crm")?.password, "p@ss");
  });

  test("names only what it has: no port, password or database is left unfilled", () => {
    assert.deepEqual(parseConnectionString("postgres://reader@db.example.com"), {
      host: "db.example.com",
      username: "reader",
    });
  });

  test("takes sslmode and libpq's other keywords from the query", () => {
    assert.deepEqual(
      parseConnectionString(
        "postgresql://reader@db.example.com/crm?sslmode=require&application_name=x",
      ),
      { database: "crm", host: "db.example.com", sslMode: "verify-full", username: "reader" },
    );
    assert.equal(
      parseConnectionString("postgres://u@localhost/crm?sslmode=disable")?.sslMode,
      "disable",
    );
    assert.equal(
      parseConnectionString("postgres://u@localhost/crm?sslmode=bogus")?.sslMode,
      undefined,
    );
    assert.deepEqual(parseConnectionString("postgres:///crm?host=db.example.com&port=6543"), {
      database: "crm",
      host: "db.example.com",
      port: "6543",
    });
  });

  test("unwraps an IPv6 host", () => {
    assert.equal(parseConnectionString("postgres://u@[::1]:5432/crm")?.host, "::1");
  });

  test("refuses what isn't a Postgres URL, or names nothing", () => {
    assert.equal(parseConnectionString("mysql://u:p@db/crm"), null);
    assert.equal(parseConnectionString("db.example.com"), null);
    assert.equal(parseConnectionString("postgres://"), null);
    assert.equal(parseConnectionString(""), null);
  });
});

describe("a .env line", () => {
  test("is read for the URL it assigns, quoted or not, exported or not", () => {
    const url = "postgres://reader:secret@db.example.com:6543/crm";

    for (const line of [
      `DATABASE_URL=${url}`,
      `DATABASE_URL="${url}"`,
      `export POSTGRES_URL='${url}'`,
      `  DATABASE_URL=${url}  # production`,
    ]) {
      assert.deepEqual(parseConnectionString(line), FULL, line);
    }
  });

  test("refuses one that holds no URL", () => {
    assert.equal(parseConnectionString("DATABASE_URL="), null);
    assert.equal(parseConnectionString("PORT=5432"), null);
  });
});

describe("a psql command", () => {
  test("fills from its short and long options", () => {
    assert.deepEqual(parseConnectionString("psql -h db.example.com -p 6543 -U reader crm"), {
      database: "crm",
      host: "db.example.com",
      port: "6543",
      username: "reader",
    });
    assert.deepEqual(
      parseConnectionString(
        "psql --host=db.example.com --port 6543 --username=reader --dbname=crm",
      ),
      { database: "crm", host: "db.example.com", port: "6543", username: "reader" },
    );
    assert.deepEqual(parseConnectionString("psql -hdb.example.com -Ureader -d crm"), {
      database: "crm",
      host: "db.example.com",
      username: "reader",
    });
  });

  test("takes the database, then the user, from its arguments, past options that take a value", () => {
    assert.deepEqual(parseConnectionString(`psql -c "select 1" -X crm reader -h db`), {
      database: "crm",
      host: "db",
      username: "reader",
    });
  });

  test("reads a URL argument, quoted or not, and a path to psql", () => {
    const url = "postgres://reader:secret@db.example.com:6543/crm";
    assert.deepEqual(parseConnectionString(`psql "${url}"`), FULL);
    assert.deepEqual(parseConnectionString(`/usr/bin/psql ${url}`), FULL);
  });

  test("takes the password and the rest from PG variables before it", () => {
    assert.deepEqual(
      parseConnectionString("PGPASSWORD='p a$s' PGSSLMODE=disable psql -h db -U reader crm"),
      { database: "crm", host: "db", password: "p a$s", sslMode: "disable", username: "reader" },
    );
  });

  test("reads one split over lines", () => {
    assert.deepEqual(
      parseConnectionString("psql \\\n  -h db.example.com \\\n  -U reader \\\n  crm"),
      {
        database: "crm",
        host: "db.example.com",
        username: "reader",
      },
    );
  });

  test("groups quoted words and drops the quotes", () => {
    assert.deepEqual(parseConnectionString(`psql --dbname="my db" -U 'read'"er" -h db`), {
      database: "my db",
      host: "db",
      username: "reader",
    });
  });

  test("refuses another command, or psql naming nothing", () => {
    assert.equal(parseConnectionString("pg_dump -h db crm"), null);
    assert.equal(parseConnectionString("psql"), null);
  });
});
