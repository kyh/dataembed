import { z } from "zod";

import type { Found } from "./found";
import { DEFAULT_PORT, jdbcParts, portOf, xmlText } from "./found";

const looseText = z.union([z.string(), z.number()]).transform(String).optional().catch(undefined);

const dbeaverConnection = z.object({
  configuration: z
    .object({
      database: looseText,
      host: looseText,
      port: looseText,
      url: looseText,
      user: looseText,
    })
    .catch({}),
  driver: looseText,
  name: looseText,
  provider: looseText,
});

const dbeaverFile = z.object({
  connections: z.record(z.string(), z.unknown()).catch({}),
});

/**
 * DBeaver's `data-sources.json`: connections keyed by id. Its users and passwords sit encrypted in
 * `credentials-config.json`, which isn't read: a user named in the configuration is.
 */
export const parseDbeaver = (text: string) =>
  Object.entries(dbeaverFile.parse(JSON.parse(text)).connections).flatMap(([id, raw]) => {
    const parsed = dbeaverConnection.safeParse(raw);

    if (!parsed.success) {
      return [];
    }

    const { configuration, driver, name, provider } = parsed.data;

    if (
      !/postgres|redshift|greenplum|timescale|cockroach|yugabyte/iu.test(`${provider} ${driver}`)
    ) {
      return [];
    }

    const fromUrl = configuration.url === undefined ? null : jdbcParts(configuration.url);
    const host = configuration.host ?? fromUrl?.host;

    if (host === undefined || host === "") {
      return [];
    }

    return [
      {
        database: configuration.database ?? fromUrl?.database ?? null,
        host,
        name: name ?? id,
        note: null,
        password: null,
        port: portOf(configuration.port) ?? fromUrl?.port ?? DEFAULT_PORT,
        source: "dbeaver",
        user: configuration.user ?? null,
      } satisfies Found,
    ];
  });

const PLIST_DICT = /<dict>(?<body>[\s\S]*?)<\/dict>/gu;

const PLIST_PAIR =
  /<key>(?<key>[^<]*)<\/key>\s*(?:<(?<tag>string|integer|real)>(?<value>[^<]*)<\/\k<tag>>|<(?<empty>string|true|false)\/>)/gu;

/**
 * TablePlus's `Connections.plist` (an XML plist; a binary one is converted first, with `plutil`):
 * an array of dicts, of which `Driver` PostgreSQL ones are kept. Passwords sit in the keychain.
 */
export const parseTablePlus = (text: string) =>
  [...text.matchAll(PLIST_DICT)].flatMap((dict) => {
    const values = new Map<string, string>();

    for (const pair of (dict.groups?.body ?? "").matchAll(PLIST_PAIR)) {
      const key = pair.groups?.key;

      if (key !== undefined) {
        values.set(xmlText(key), xmlText(pair.groups?.value ?? ""));
      }
    }

    const host = values.get("DatabaseHost");

    if (!/postgres/iu.test(values.get("Driver") ?? "") || host === undefined || host === "") {
      return [];
    }

    return [
      {
        database: values.get("DatabaseName") || null,
        host,
        name: values.get("ConnectionName") ?? host,
        note: values.get("isUseSSH") === "1" ? "through an SSH tunnel TablePlus opens" : null,
        password: null,
        port: portOf(values.get("DatabasePort")) ?? DEFAULT_PORT,
        source: "tableplus",
        user: values.get("DatabaseUser") || null,
      } satisfies Found,
    ];
  });

const pgadminServer = z.object({
  Host: looseText,
  MaintenanceDB: looseText,
  Name: looseText,
  Port: looseText,
  Username: looseText,
});

const pgadminExport = z.object({ Servers: z.record(z.string(), z.unknown()).catch({}) });

/** pgAdmin 4's `servers.json` (its import and export format). */
export const parsePgadminServers = (text: string) =>
  Object.values(pgadminExport.parse(JSON.parse(text)).Servers).flatMap((raw) => {
    const parsed = pgadminServer.safeParse(raw);

    if (!parsed.success || parsed.data.Host === undefined || parsed.data.Host === "") {
      return [];
    }

    const { Host, MaintenanceDB, Name, Port, Username } = parsed.data;

    return [
      {
        database: MaintenanceDB ?? null,
        host: Host,
        name: Name ?? Host,
        note: null,
        password: null,
        port: portOf(Port) ?? DEFAULT_PORT,
        source: "pgadmin",
        user: Username ?? null,
      } satisfies Found,
    ];
  });

export const pgadminRow = z.object({
  host: z.string().nullable(),
  maintenance_db: z.string().nullable(),
  name: z.string(),
  port: z.number().nullable(),
  username: z.string().nullable(),
});

/** A row of the `server` table of pgAdmin 4's own `pgadmin4.db`. */
export const pgadminFound = (row: z.infer<typeof pgadminRow>) =>
  row.host === null || row.host === ""
    ? []
    : [
        {
          database: row.maintenance_db,
          host: row.host,
          name: row.name,
          note: null,
          password: null,
          port: portOf(row.port) ?? DEFAULT_PORT,
          source: "pgadmin",
          user: row.username,
        } satisfies Found,
      ];

const DATA_SOURCE = /<data-source\b(?<attributes>[^>]*)>(?<body>[\s\S]*?)<\/data-source>/gu;

const attributeOf = (attributes: string, name: string) => {
  const match = new RegExp(`\\b${name}="(?<value>[^"]*)"`, "u").exec(attributes);

  return match?.groups?.value === undefined ? null : xmlText(match.groups.value);
};

const elementOf = (body: string, name: string) => {
  const match = new RegExp(`<${name}>(?<value>[^<]*)</${name}>`, "u").exec(body);

  return match?.groups?.value === undefined ? null : xmlText(match.groups.value);
};

/**
 * DataGrip's (and every JetBrains IDE's) `dataSources.xml`, with `dataSources.local.xml` beside it
 * for the users, matched by uuid. Only `jdbc:postgresql` URLs are kept.
 */
export const parseDataGrip = (sources: string, local = "") => {
  const users = new Map<string, string>();

  for (const match of local.matchAll(DATA_SOURCE)) {
    const uuid = attributeOf(match.groups?.attributes ?? "", "uuid");
    const user = elementOf(match.groups?.body ?? "", "user-name");

    if (uuid !== null && user !== null) {
      users.set(uuid, user);
    }
  }

  return [...sources.matchAll(DATA_SOURCE)].flatMap((match) => {
    const attributes = match.groups?.attributes ?? "";
    const url = elementOf(match.groups?.body ?? "", "jdbc-url");
    const parts = url === null ? null : jdbcParts(url);

    if (parts === null) {
      return [];
    }

    const uuid = attributeOf(attributes, "uuid");

    return [
      {
        ...parts,
        name: attributeOf(attributes, "name") ?? parts.host,
        note: null,
        password: null,
        source: "datagrip",
        user: uuid === null ? null : (users.get(uuid) ?? null),
      } satisfies Found,
    ];
  });
};
