import { z } from "zod";

import type { Found } from "./found";
import { portOf } from "./found";

const POSTGRES_IMAGES = /postgres|postgis|timescale|pgvector|supabase\/postgres|citus|paradedb/iu;

const psLine = z.object({
  ID: z.string(),
  Image: z.string(),
  Names: z.string(),
  Ports: z.string().catch(""),
});

export type DockerContainer = z.infer<typeof psLine> & { env: readonly string[] };

const PUBLISHED = /^(?<host>[^\s,]*?):(?<published>\d+)->(?<inner>\d+)\/tcp$/u;

/** Each `docker ps --format '{{json .}}'` line naming a Postgres image, without its environment. */
export const parseDockerPs = (text: string) =>
  text.split(/\r?\n/u).flatMap((line) => {
    if (line.trim() === "") {
      return [];
    }

    const parsed = psLine.safeParse(JSON.parse(line));

    return parsed.success && POSTGRES_IMAGES.test(parsed.data.Image) ? [parsed.data] : [];
  });

const envOf = (env: readonly string[], name: string) => {
  const entry = env.find((line) => line.startsWith(`${name}=`));

  return entry === undefined ? null : entry.slice(name.length + 1);
};

/**
 * A container's port 5432 published on this computer, as `localhost`: one bound to every address
 * (`0.0.0.0`, `::`) is reached there too. Its user, database and password come from the image's
 * environment (`POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`) and their defaults.
 */
export const dockerFound = (container: DockerContainer) => {
  const published = container.Ports.split(",")
    .map((part) => PUBLISHED.exec(part.trim())?.groups)
    .find((groups) => groups?.inner === "5432");

  const port = portOf(published?.published);

  if (port === null) {
    return [];
  }

  const bound = published?.host ?? "";
  const host = ["", "0.0.0.0", "::", "[::]"].includes(bound) ? "localhost" : bound;
  const user = envOf(container.env, "POSTGRES_USER") ?? "postgres";

  return [
    {
      database: envOf(container.env, "POSTGRES_DB") ?? user,
      host,
      name: container.Names,
      note: null,
      password: envOf(container.env, "POSTGRES_PASSWORD"),
      port,
      source: "docker",
      user,
    } satisfies Found,
  ];
};
