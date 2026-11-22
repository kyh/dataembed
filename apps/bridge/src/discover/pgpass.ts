import type { Found } from "./found";
import { DEFAULT_PORT, portOf } from "./found";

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

const named = (value: string | undefined) =>
  value === undefined || value === "" || value === "*" ? null : value;

/**
 * `~/.pgpass` (`%APPDATA%\postgresql\pgpass.conf`): `host:port:database:user:password` per line.
 * A `*` host or a line of too few fields names no connection; a `*` port is Postgres's. `\:` and
 * `\\` are the characters they escape.
 */
export const parsePgpass = (text: string) =>
  text.split(/\r?\n/u).flatMap((line) => {
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      return [];
    }

    const [host, port, database, user, password] = fieldsOf(line);
    const hostName = named(host);

    if (hostName === null || password === undefined) {
      return [];
    }

    return [
      {
        database: named(database),
        host: hostName,
        name: `${user ?? "*"}@${hostName}`,
        note: null,
        password,
        port: portOf(port) ?? DEFAULT_PORT,
        source: "pgpass",
        user: named(user),
      } satisfies Found,
    ];
  });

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
        note: null,
        password: keys.get("password") ?? null,
        port: portOf(keys.get("port")) ?? DEFAULT_PORT,
        source: "pg_service",
        user: keys.get("user") ?? null,
      } satisfies Found,
    ];
  });
};
