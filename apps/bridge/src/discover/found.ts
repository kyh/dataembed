/** A Postgres this computer seems to reach, as some tool on it saved or runs it. */
export interface Found {
  database: string | null;
  host: string;
  /** Shown only when the person picks this one (`discover --reveal <n>`). */
  password: string | null;
  port: number;
  /** What it is called where it was found. */
  name: string;
  /** Something to do before it answers: “not connected: run sdm connect prod”. */
  note: string | null;
  source:
    | "datagrip"
    | "dbeaver"
    | "docker"
    | "pg_service"
    | "pgadmin"
    | "pgpass"
    | "sdm"
    | "tableplus";
  user: string | null;
}

export const DEFAULT_PORT = 5432;

/** A port as text, or null when it isn't one. */
export const portOf = (text: string | number | null | undefined) => {
  const port = Number(text);

  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
};

const JDBC =
  /^jdbc:postgresql:\/\/(?<host>\[[^\]]+\]|[^:/?]+)(?::(?<port>\d+))?(?:\/(?<database>[^?;]*))?/u;

/** `jdbc:postgresql://host:5433/crm?ssl=true` as its parts; null for any other URL. */
export const jdbcParts = (url: string) => {
  const groups = JDBC.exec(url.trim())?.groups;

  if (groups?.host === undefined) {
    return null;
  }

  return {
    database: groups.database ? decodeURIComponent(groups.database) : null,
    host: groups.host.replaceAll(/^\[|\]$/gu, ""),
    port: portOf(groups.port) ?? DEFAULT_PORT,
  };
};

/** Each named entity of a little XML: `&amp;` and the rest, and numeric ones. */
export const xmlText = (text: string) =>
  text
    .replaceAll(/&#x(?<hex>[\da-f]+);/giu, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replaceAll(/&#(?<decimal>\d+);/gu, (_, decimal: string) =>
      String.fromCodePoint(Number(decimal)),
    )
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
