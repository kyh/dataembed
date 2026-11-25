const ROUTE_SCHEME = "dataembed:";
const CONNECTION_SCHEMES = new Set(["postgres:", "postgresql:"]);
const CONNECTION_MAX = 4096;
const CONNECTION_KEPT_MS = 5 * 60 * 1000;

/** The schemes the OS hands the app: its own, and Postgres connection strings. */
export const LINK_SCHEMES = ["dataembed", "postgres", "postgresql"] as const;

type Link = { kind: "route"; path: string } | { kind: "connection"; connection: string };

/**
 * `dataembed://acme/x` is `/acme/x`; `postgres://…` is a connection string, kept whole and never
 * put in a URL or a log. Anything else, or a `dataembed://` link naming a user or a port, is null.
 */
export const readLink = (text: string) => {
  let url: URL;

  try {
    url = new URL(text);
  } catch {
    return null;
  }

  if (CONNECTION_SCHEMES.has(url.protocol)) {
    return text.length <= CONNECTION_MAX
      ? ({ connection: text, kind: "connection" } satisfies Link)
      : null;
  }

  if (
    url.protocol !== ROUTE_SCHEME ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    return null;
  }

  const pathname = url.pathname === "" ? "/" : url.pathname;
  const path = url.host === "" ? pathname : `/${url.host}${pathname === "/" ? "" : pathname}`;

  return { kind: "route", path: `${path}${url.search}${url.hash}` } satisfies Link;
};

/**
 * The one connection string a link brought, held for a page of ours to take once, for five minutes:
 * a link that launched the app arrives before any page listens.
 */
export const createConnectionHold = () => {
  let held: { at: number; connection: string } | null = null;

  return {
    keep: (connection: string, now: number) => {
      held = { at: now, connection };
    },
    take: (now: number) => {
      const taken = held;
      held = null;

      return taken !== null && now - taken.at <= CONNECTION_KEPT_MS ? taken.connection : null;
    },
  };
};
