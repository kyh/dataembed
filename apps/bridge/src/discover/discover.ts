import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";

import { z } from "zod";

import { bridgeEnv } from "../env.ts";
import type { Found } from "./found.ts";
import { parsePgpass, parsePgService } from "./pgpass.ts";

const PORT_LOOK_MS = 300;

const LOCAL_PORTS = [5432, 5433, 5434, 5435, 5436, 5437, 5438, 5439];

interface Looked {
  found: Found[];
  places: { place: string; result: string }[];
}

const home = homedir();
const env = bridgeEnv();
const { platform } = process;
const appData = env.APPDATA ?? path.join(home, "AppData", "Roaming");

const failure = z.object({ code: z.union([z.string(), z.number()]) });

const whyNot = (error: Error | null) => {
  if (failure.safeParse(error).data?.code === "ENOENT") {
    return "not found";
  }

  return error?.message.split("\n")[0] ?? "failed";
};

type Look = () => Promise<Found[]>;

const fileLook = (file: string, parse: (text: string) => Found[]) =>
  (async () => parse(await readFile(file, "utf-8"))) satisfies Look;

/** `PGPASSFILE`, else libpq's own place for it on this system. */
export const pgpassFile =
  env.PGPASSFILE ??
  (platform === "win32"
    ? path.join(appData, "postgresql", "pgpass.conf")
    : path.join(home, ".pgpass"));

const pgServiceFiles = [
  env.PGSERVICEFILE ??
    (platform === "win32"
      ? path.join(appData, "postgresql", ".pg_service.conf")
      : path.join(home, ".pg_service.conf")),
  ...(env.PGSYSCONFDIR === undefined ? [] : [path.join(env.PGSYSCONFDIR, "pg_service.conf")]),
];

const answers = async (port: number) => {
  const socket = connect({ host: "127.0.0.1", port });

  try {
    await once(socket, "connect", { signal: AbortSignal.timeout(PORT_LOOK_MS) });

    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
};

const localPorts: Look = async () => {
  const looked = await Promise.all(
    LOCAL_PORTS.map(async (port) => ({ open: await answers(port), port })),
  );

  return looked
    .filter(({ open }) => open)
    .map(
      ({ port }) =>
        ({
          database: null,
          host: "localhost",
          name: `localhost:${port}`,
          password: null,
          port,
          source: "port",
          user: null,
        }) satisfies Found,
    );
};

const LOOKS: readonly (readonly [place: string, look: Look])[] = [
  ["localhost, ports 5432–5439", localPorts],
  [pgpassFile, fileLook(pgpassFile, parsePgpass)],
  ...pgServiceFiles.map((file) => [file, fileLook(file, parsePgService)] as const),
];

/**
 * What Postgres's own conventions say this computer reaches: a server answering on a local port,
 * `.pgpass` and `pg_service.conf`. Each look on its own: one failing hides none.
 */
export const discover = async () => {
  const results = await Promise.all(
    LOOKS.map(async ([place, look]) => {
      try {
        const found = await look();

        return { found, place, result: found.length === 0 ? "none" : `${found.length} found` };
      } catch (error) {
        return { found: [], place, result: whyNot(error instanceof Error ? error : null) };
      }
    }),
  );

  return {
    found: results.flatMap(({ found }) => found),
    places: results.map(({ place, result }) => ({ place, result })),
  } satisfies Looked;
};
