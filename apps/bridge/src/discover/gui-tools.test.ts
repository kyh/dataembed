import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dockerFound, parseDockerPs } from "./docker";
import type { Found } from "./found";
import {
  parseDataGrip,
  parseDbeaver,
  parsePgadminServers,
  parseTablePlus,
  pgadminFound,
} from "./gui-tools";

const brief = (found: readonly Found[]) =>
  found.map(({ database, host, name, port, user }) => ({ database, host, name, port, user }));

describe("DBeaver's data-sources.json", () => {
  test("keeps Postgres connections, from their host or their JDBC URL", () => {
    const text = JSON.stringify({
      connections: {
        "postgres-jdbc-1": {
          configuration: { database: "crm", host: "localhost", port: "10001", user: "reader" },
          driver: "postgres-jdbc",
          name: "CRM via sdm",
          provider: "postgresql",
        },
        "postgres-jdbc-2": {
          configuration: { url: "jdbc:postgresql://100.64.1.2:5433/orders?ssl=true" },
          driver: "postgres-jdbc",
          provider: "postgresql",
        },
        "mysql-1": { configuration: { host: "mysql.local" }, provider: "mysql" },
        broken: "not an object",
      },
      folders: {},
    });

    assert.deepEqual(brief(parseDbeaver(text)), [
      { database: "crm", host: "localhost", name: "CRM via sdm", port: 10_001, user: "reader" },
      { database: "orders", host: "100.64.1.2", name: "postgres-jdbc-2", port: 5433, user: null },
    ]);
  });
});

describe("TablePlus's Connections.plist", () => {
  test("keeps PostgreSQL connections, entities decoded", () => {
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><array>
  <dict>
    <key>ConnectionName</key><string>Prod &amp; replicas</string>
    <key>DatabaseHost</key><string>127.0.0.1</string>
    <key>DatabasePort</key><string>10003</string>
    <key>DatabaseName</key><string>crm</string>
    <key>DatabaseUser</key><string>reader</string>
    <key>Driver</key><string>PostgreSQL</string>
    <key>isUseSSH</key><integer>0</integer>
  </dict>
  <dict>
    <key>ConnectionName</key><string>Cache</string>
    <key>DatabaseHost</key><string>localhost</string>
    <key>Driver</key><string>Redis</string>
  </dict>
</array></plist>`;

    assert.deepEqual(brief(parseTablePlus(plist)), [
      { database: "crm", host: "127.0.0.1", name: "Prod & replicas", port: 10_003, user: "reader" },
    ]);
  });
});

describe("pgAdmin", () => {
  test("reads servers.json, and rows of its own database's server table", () => {
    const text = JSON.stringify({
      Servers: {
        "1": {
          Group: "Servers",
          Host: "localhost",
          MaintenanceDB: "postgres",
          Name: "Local",
          Port: 5432,
          Username: "postgres",
        },
        "2": { Name: "No host" },
      },
    });

    assert.deepEqual(brief(parsePgadminServers(text)), [
      { database: "postgres", host: "localhost", name: "Local", port: 5432, user: "postgres" },
    ]);
    assert.deepEqual(
      brief(
        pgadminFound({
          host: "db.tail1234.ts.net",
          maintenance_db: "analytics",
          name: "Warehouse",
          port: 6543,
          username: "kim",
        }),
      ),
      [
        {
          database: "analytics",
          host: "db.tail1234.ts.net",
          name: "Warehouse",
          port: 6543,
          user: "kim",
        },
      ],
    );
  });
});

describe("DataGrip's dataSources.xml", () => {
  test("keeps jdbc:postgresql sources, their users from dataSources.local.xml", () => {
    const sources = `<project version="4">
  <component name="DataSourceManagerImpl" format="xml" multifile-model="true">
    <data-source source="LOCAL" name="crm@localhost" uuid="a1">
      <driver-ref>postgresql</driver-ref>
      <jdbc-url>jdbc:postgresql://localhost:10001/crm</jdbc-url>
    </data-source>
    <data-source source="LOCAL" name="mysql" uuid="b2">
      <jdbc-url>jdbc:mysql://localhost:3306/shop</jdbc-url>
    </data-source>
  </component>
</project>`;

    const local = `<project version="4"><component name="dataSourceStorageLocal">
    <data-source name="crm@localhost" uuid="a1"><user-name>reader</user-name></data-source>
  </component></project>`;

    assert.deepEqual(brief(parseDataGrip(sources, local)), [
      { database: "crm", host: "localhost", name: "crm@localhost", port: 10_001, user: "reader" },
    ]);
  });
});

describe("docker ps", () => {
  test("keeps Postgres images with port 5432 published, and reads their environment", () => {
    const ps = [
      JSON.stringify({
        ID: "abc123",
        Image: "postgres:17",
        Names: "crm-db",
        Ports: "0.0.0.0:55432->5432/tcp, [::]:55432->5432/tcp",
      }),
      JSON.stringify({ ID: "def456", Image: "redis:7", Names: "cache", Ports: "6379/tcp" }),
      JSON.stringify({
        ID: "fed789",
        Image: "postgis/postgis",
        Names: "unpublished",
        Ports: "5432/tcp",
      }),
    ].join("\n");

    const containers = parseDockerPs(ps);
    assert.deepEqual(
      containers.map(({ Names }) => Names),
      ["crm-db", "unpublished"],
    );

    const [published, unpublished] = containers;
    assert.ok(published && unpublished);

    assert.deepEqual(
      dockerFound({ ...published, env: ["POSTGRES_USER=app", "POSTGRES_PASSWORD=secret"] }),
      [
        {
          database: "app",
          host: "localhost",
          name: "crm-db",
          note: null,
          password: "secret",
          port: 55_432,
          source: "docker",
          user: "app",
        },
      ],
    );
    assert.deepEqual(dockerFound({ ...unpublished, env: [] }), []);
  });
});
