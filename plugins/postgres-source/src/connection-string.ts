import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";

import type { ConnectionDraft } from "./connection-draft";

type Keyword = "dbname" | "host" | "password" | "port" | "sslmode" | "user";

type Settings = ReadonlyMap<Keyword, string>;

type TextField = "database" | "host" | "password" | "port" | "username";

export type ConnectionFill = Partial<Pick<ConnectionDraft, TextField | "sslMode">>;

const FIELD_OF_KEYWORD = [
  ["host", "host"],
  ["port", "port"],
  ["dbname", "database"],
  ["user", "username"],
  ["password", "password"],
] as const satisfies readonly (readonly [Keyword, TextField])[];

const SSL_MODES = new Map<string, PostgresSslMode>([
  ["allow", "verify-full"],
  ["disable", "disable"],
  ["prefer", "verify-full"],
  ["require", "verify-full"],
  ["verify-ca", "verify-full"],
  ["verify-full", "verify-full"],
]);

const KEYWORDS = new Set<string>(["dbname", "host", "password", "port", "sslmode", "user"]);

const isKeyword = (name: string): name is Keyword => KEYWORDS.has(name);

const ENVIRONMENT = new Map<string, Keyword>([
  ["PGDATABASE", "dbname"],
  ["PGHOST", "host"],
  ["PGPASSWORD", "password"],
  ["PGPORT", "port"],
  ["PGSSLMODE", "sslmode"],
  ["PGUSER", "user"],
]);

const PSQL_OPTIONS = new Map<string, Keyword>([
  ["U", "user"],
  ["d", "dbname"],
  ["dbname", "dbname"],
  ["h", "host"],
  ["host", "host"],
  ["p", "port"],
  ["port", "port"],
  ["username", "user"],
]);

const PSQL_OPTIONS_WITH_VALUES = new Set(["F", "L", "P", "R", "T", "c", "f", "o", "v"]);

const ASSIGNMENT = /^(?<name>[A-Za-z_]\w*)=(?<value>.*)$/su;

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const wordsOf = (text: string) => {
  const words = [...text.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"']+)+/gu)].map(([word]) => word);
  const comment = words.findIndex((word) => word.startsWith("#"));

  return words
    .slice(0, comment === -1 ? undefined : comment)
    .flatMap((word) =>
      word === "\\"
        ? []
        : [word.replaceAll(/"(?<double>[^"]*)"|'(?<single>[^']*)'/gu, "$<double>$<single>")],
    );
};

const urlSettings = (text: string) => {
  if (!/^postgres(?:ql)?:\/\//iu.test(text) || !URL.canParse(text)) {
    return null;
  }

  const url = new URL(text);

  const parts: [Keyword, string][] = [
    ["host", url.hostname.replace(/^\[(?<address>.*)\]$/u, "$<address>")],
    ["port", url.port],
    ["dbname", decoded(url.pathname.replace(/^\//u, ""))],
    ["user", decoded(url.username)],
    ["password", decoded(url.password)],
  ];

  const query = [...url.searchParams].flatMap(([name, value]) =>
    isKeyword(name) ? [[name, value] satisfies [Keyword, string]] : [],
  );

  return new Map([...parts, ...query].filter(([, value]) => value !== "")) satisfies Settings;
};

const psqlSettings = (args: readonly string[], environment: Settings) => {
  const settings = new Map(environment);
  const positional: string[] = [];
  let next = 0;

  const valueAfter = (inline: string) => {
    if (inline !== "") {
      return inline;
    }

    next += 1;

    return args[next] ?? "";
  };

  for (; next < args.length; next += 1) {
    const arg = args[next] ?? "";
    const long = /^--(?<name>[a-z-]+)(?:=(?<value>.*))?$/su.exec(arg)?.groups;
    const short = /^-(?<name>[A-Za-z])(?<value>.*)$/su.exec(arg)?.groups;

    if (long) {
      const keyword = PSQL_OPTIONS.get(long.name ?? "");

      if (keyword) {
        settings.set(keyword, valueAfter(long.value ?? ""));
      }
    } else if (short) {
      const letter = short.name ?? "";
      const keyword = PSQL_OPTIONS.get(letter);

      if (keyword) {
        settings.set(keyword, valueAfter(short.value ?? ""));
      } else if (PSQL_OPTIONS_WITH_VALUES.has(letter)) {
        valueAfter(short.value ?? "");
      }
    } else {
      positional.push(arg);
    }
  }

  const [database, user] = positional;
  const url = database === undefined ? null : urlSettings(database);

  if (url) {
    return new Map([...settings, ...url]) satisfies Settings;
  }

  for (const [keyword, value] of [
    ["dbname", database],
    ["user", user],
  ] satisfies [Keyword, string | undefined][]) {
    if (value !== undefined) {
      settings.set(keyword, value);
    }
  }

  return settings satisfies Settings;
};

const settingsOf = (text: string) => {
  const words = wordsOf(text);
  const start = words[0] === "export" ? 1 : 0;
  const environment = new Map<Keyword, string>();
  let assignments = 0;
  let lastValue = "";

  for (const word of words.slice(start)) {
    const assignment = ASSIGNMENT.exec(word)?.groups;

    if (!assignment) {
      break;
    }

    assignments += 1;
    lastValue = assignment.value ?? "";
    const keyword = ENVIRONMENT.get(assignment.name ?? "");

    if (keyword) {
      environment.set(keyword, lastValue);
    }
  }

  const command = words.slice(start + assignments);
  const [program] = command;

  if (program === undefined) {
    return assignments === 1 ? urlSettings(lastValue) : null;
  }

  if (program === "psql" || program.endsWith("/psql")) {
    return psqlSettings(command.slice(1), environment);
  }

  return assignments === 0 && command.length === 1 ? urlSettings(program) : null;
};

/**
 * The fields a pasted connection string names: a `postgres://` or `postgresql://` URL, a `.env`
 * line holding one (`DATABASE_URL=…`), or a `psql` command (its options, a URL or the database
 * and user, and `PG*` variables before it). Null when it is none of them, or names nothing. libpq's
 * sslmodes that encrypt become Verify, `disable` becomes Off.
 */
export const parseConnectionString = (text: string) => {
  const settings = settingsOf(text.trim());

  if (settings === null) {
    return null;
  }

  const fill: ConnectionFill = {};

  for (const [keyword, field] of FIELD_OF_KEYWORD) {
    const value = settings.get(keyword)?.trim();

    if (value) {
      fill[field] = value;
    }
  }

  const sslMode = SSL_MODES.get(settings.get("sslmode")?.trim().toLowerCase() ?? "");

  if (sslMode) {
    fill.sslMode = sslMode;
  }

  return Object.keys(fill).length > 0 ? fill : null;
};
