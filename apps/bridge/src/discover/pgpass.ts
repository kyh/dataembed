import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";

import type { Found } from "./found.ts";
import { DEFAULT_PORT, portOf } from "./found.ts";

const fieldsOf = (line: string) => {
  const fields: string[] = [];
  let current = "";

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (char === "\\" && index + 1 < line.length) {
      current += line[index + 1];
      index += 1;
    } else if (char === ":") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  return [...fields, current];
};

const named = (value: string) => (value === "*" ? null : value);

/** A `.pgpass` line, a `*` (null) matching any host, port, database or user, as libpq reads it. */
export interface PgpassLine {
  database: string | null;
  host: string | null;
  password: string;
  port: number | null;
  user: string | null;
}

/**
 * `~/.pgpass` (`%APPDATA%\postgresql\pgpass.conf`): `host:port:database:user:password` per line.
 * A line of too few fields, a blank field or a port that isn't one matches nothing. `\:` and `\\` are the
 * characters they escape.
 */
export const pgpassLines = (text: string) =>
  text.split(/\r?\n/u).flatMap((line) => {
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      return [];
    }

    const [host = "", port = "", database = "", user = "", password] = fieldsOf(line);
    const portText = named(port);
    const portNumber = portText === null ? null : portOf(portText);

    if (
      password === undefined ||
      [host, port, database, user].includes("") ||
      (portText !== null && portNumber === null)
    ) {
      return [];
    }

    return [
      {
        database: named(database),
        host: named(host),
        password,
        port: portNumber,
        user: named(user),
      } satisfies PgpassLine,
    ];
  });

/** The first line's password for `login`, as libpq picks it; null when none matches. */
export const pgpassPasswordFor = (lines: PgpassLine[], login: LoginKey) =>
  lines.find(
    (line) =>
      (line.host === null || line.host === login.host) &&
      (line.port === null || line.port === login.port) &&
      (line.database === null || line.database === login.database) &&
      (line.user === null || line.user === login.user),
  )?.password ?? null;

/** The `.pgpass` lines discovery lists: a `*` host names no connection, a `*` port is Postgres's. */
export const parsePgpass = (text: string) =>
  pgpassLines(text).flatMap(({ database, host, password, port, user }) =>
    host === null
      ? []
      : [
          {
            database,
            host,
            name: `${user ?? "*"}@${host}`,
            password,
            port: port ?? DEFAULT_PORT,
            source: "pgpass",
            user,
          } satisfies Found,
        ],
  );

/**
 * `pg_service.conf` (`~/.pg_service.conf`, `PGSERVICEFILE`): INI sections of libpq keys. A section
 * with no host is a socket connection, which a bridge can't reach.
 */
export const parsePgService = (text: string) => {
  const sections: { keys: Map<string, string>; name: string }[] = [];

  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    const section = /^\[(?<name>[^\]]+)\]$/u.exec(line)?.groups?.name;

    if (section !== undefined) {
      sections.push({ keys: new Map(), name: section.trim() });
      continue;
    }

    const pair = /^(?<key>[A-Za-z_]+)\s*=\s*(?<value>.*)$/u.exec(line)?.groups;

    if (pair?.key !== undefined && !line.startsWith("#")) {
      sections.at(-1)?.keys.set(pair.key.toLowerCase(), pair.value?.trim() ?? "");
    }
  }

  return sections.flatMap(({ keys, name }) => {
    const host = keys.get("host") ?? keys.get("hostaddr");

    if (host === undefined || host === "" || host.startsWith("/")) {
      return [];
    }

    return [
      {
        database: keys.get("dbname") ?? null,
        host,
        name,
        password: keys.get("password") ?? null,
        port: portOf(keys.get("port")) ?? DEFAULT_PORT,
        source: "pg_service",
        user: keys.get("user") ?? null,
      } satisfies Found,
    ];
  });
};
