import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { z } from "zod";

import { dockerFound, parseDockerPs } from "./docker";
import type { Found } from "./found";
import {
  parseDataGrip,
  parseDbeaver,
  parsePgadminServers,
  parseTablePlus,
  pgadminFound,
  pgadminRow,
} from "./gui-tools";
import { parsePgpass, parsePgService } from "./pgpass";
import { parseSdmStatus } from "./sdm";

const run = promisify(execFile);
const COMMAND_TIMEOUT_MS = 10_000;

interface Looked {
  found: Found[];
  places: { place: string; result: string }[];
}

const home = homedir();
const { env, platform } = process;

const byPlatform = (places: { darwin: string; other: string; win32: string }) => {
  switch (platform) {
    case "darwin": {
      return places.darwin;
    }

    case "win32": {
      return places.win32;
    }

    default: {
      return places.other;
    }
  }
};

const appData = env.APPDATA ?? path.join(home, "AppData", "Roaming");

const command = async (file: string, args: readonly string[]) => {
  const { stdout } = await run(file, [...args], {
    maxBuffer: 8 * 1024 * 1024,
    timeout: COMMAND_TIMEOUT_MS,
    windowsHide: true,
  });

  return stdout;
};

const failure = z.object({ code: z.union([z.string(), z.number()]) });

const whyNot = (error: Error | null) => {
  if (failure.safeParse(error).data?.code === "ENOENT") {
    return "not found";
  }

  return error?.message.split("\n")[0] ?? "failed";
};

type Look = () => Found[] | Promise<Found[]>;

const sdm: Look = async () => parseSdmStatus(await command("sdm", ["status"]));

const docker: Look = async () => {
  const containers = parseDockerPs(await command("docker", ["ps", "--format", "{{json .}}"]));

  const found = await Promise.all(
    containers.map(async (container) => {
      const inspected = await command("docker", [
        "inspect",
        "--format",
        "{{json .Config.Env}}",
        container.ID,
      ]).catch(() => "[]");

      const environment = z.array(z.string()).catch([]).parse(JSON.parse(inspected));

      return dockerFound({ ...container, env: environment });
    }),
  );

  return found.flat();
};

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

const dbeaverWorkspace = byPlatform({
  darwin: path.join(home, "Library", "DBeaverData", "workspace6"),
  other: path.join(home, ".local", "share", "DBeaverData", "workspace6"),
  win32: path.join(appData, "DBeaverData", "workspace6"),
});

const filesUnder = async (root: string, wanted: (name: string) => boolean) => {
  const entries = await readdir(root, { recursive: true });

  return entries
    .filter((entry) => wanted(path.basename(entry)))
    .map((entry) => path.join(root, entry));
};

const dbeaver: Look = async () => {
  const files = await filesUnder(
    dbeaverWorkspace,
    (name) => name.startsWith("data-sources") && name.endsWith(".json"),
  );

  const found = await Promise.all(
    files.map(async (file) => parseDbeaver(await readFile(file, "utf-8"))),
  );

  return found.flat();
};

const tablePlusFile =
  platform === "win32"
    ? path.join(
        env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"),
        "com.tinyapp.TablePlus",
        "data",
        "Connections.plist",
      )
    : path.join(
        home,
        "Library",
        "Application Support",
        "com.tinyapp.TablePlus",
        "Data",
        "Connections.plist",
      );

const tablePlus: Look = async () => {
  const raw = await readFile(tablePlusFile);
  const binary = raw.subarray(0, 6).toString("latin1") === "bplist";

  const text = binary
    ? await command("plutil", ["-convert", "xml1", "-o", "-", tablePlusFile])
    : raw.toString("utf-8");

  return parseTablePlus(text);
};

const pgadminDir =
  platform === "win32" ? path.join(appData, "pgAdmin") : path.join(home, ".pgadmin");

const pgadmin: Look = () => {
  const database = new DatabaseSync(path.join(pgadminDir, "pgadmin4.db"), { readOnly: true });

  try {
    const rows = database
      .prepare("SELECT name, host, port, maintenance_db, username FROM server")
      .all();

    return z.array(pgadminRow).parse(rows).flatMap(pgadminFound);
  } finally {
    database.close();
  }
};

const pgadminExport: Look = async () =>
  parsePgadminServers(await readFile(path.join(pgadminDir, "servers.json"), "utf-8"));

const jetbrainsDir = byPlatform({
  darwin: path.join(home, "Library", "Application Support", "JetBrains"),
  other: path.join(home, ".config", "JetBrains"),
  win32: path.join(appData, "JetBrains"),
});

const dataGrip: Look = async () => {
  const roots = [path.join(process.cwd(), ".idea"), jetbrainsDir];

  const perRoot = await Promise.all(
    roots.map((root) => filesUnder(root, (name) => name === "dataSources.xml").catch(() => [])),
  );

  const files = perRoot.flat();

  if (files.length === 0) {
    throw Object.assign(new Error("not found"), { code: "ENOENT" });
  }

  const found = await Promise.all(
    files.map(async (file) =>
      parseDataGrip(
        await readFile(file, "utf-8"),
        await readFile(path.join(path.dirname(file), "dataSources.local.xml"), "utf-8").catch(
          () => "",
        ),
      ),
    ),
  );

  return found.flat();
};

const LOOKS: readonly (readonly [place: string, look: Look])[] = [
  ["sdm status", sdm],
  ["docker ps", docker],
  [pgpassFile, fileLook(pgpassFile, parsePgpass)],
  ...pgServiceFiles.map((file) => [file, fileLook(file, parsePgService)] as const),
  [`DBeaver (${dbeaverWorkspace})`, dbeaver],
  [`TablePlus (${tablePlusFile})`, tablePlus],
  [`pgAdmin (${path.join(pgadminDir, "pgadmin4.db")})`, pgadmin],
  [`pgAdmin export (${path.join(pgadminDir, "servers.json")})`, pgadminExport],
  [`DataGrip (${jetbrainsDir}, ./.idea)`, dataGrip],
];

/** Everything every tool on this computer saved or runs, each look on its own: one failing hides none. */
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
