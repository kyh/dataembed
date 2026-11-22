/** A Postgres this computer seems to reach, by Postgres's own conventions. */
export interface Found {
  database: string | null;
  host: string;
  /** What it is called where it was found. */
  name: string;
  /** `.pgpass`'s own, which the bridge signs in with when nothing else is kept: never shown. */
  password: string | null;
  port: number;
  source: "pg_service" | "pgpass" | "port";
  user: string | null;
}

export const DEFAULT_PORT = 5432;

/** A port as text, or null when it isn't one. */
export const portOf = (text: string | number | null | undefined) => {
  const port = Number(text);

  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
};
