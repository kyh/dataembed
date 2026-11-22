import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { bridgeTargetSchema } from "@repo/contract/bridge/bridge-schema";
import { z } from "zod";

export const pairingSchema = z.object({
  /** Vercel's protection bypass for a protected preview deployment, sent with every request. */
  bypass: z.string().nullable().default(null),
  bridge: z.object({ id: z.string(), name: z.string(), target: bridgeTargetSchema }),
  token: z.string(),
  url: z.string(),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type Pairing = z.infer<typeof pairingSchema>;

const storeSchema = z.object({ pairings: z.array(pairingSchema) });

interface Places {
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
}

const here: Places = { env: process.env, home: homedir(), platform: process.platform };

/**
 * One file per computer user, readable by them alone (0600 in a 0700 folder; on Windows, the
 * profile's own ACL): macOS's Application Support, Windows' %APPDATA%, else $XDG_CONFIG_HOME.
 * `DATAEMBED_BRIDGE_CONFIG` names another.
 */
export const configPath = ({ env, home, platform }: Places = here) => {
  if (env.DATAEMBED_BRIDGE_CONFIG) {
    return env.DATAEMBED_BRIDGE_CONFIG;
  }

  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "dataembed", "bridge.json");
  }

  if (platform === "win32") {
    return path.join(
      env.APPDATA ?? path.join(home, "AppData", "Roaming"),
      "dataembed",
      "bridge.json",
    );
  }

  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "dataembed", "bridge.json");
};

const missingFile = z.object({ code: z.literal("ENOENT") });

export const readPairings = async (file = configPath()) => {
  let text: string;

  try {
    text = await readFile(file, "utf-8");
  } catch (error) {
    if (missingFile.safeParse(error).success) {
      return [];
    }

    throw error;
  }

  return storeSchema.parse(JSON.parse(text)).pairings;
};

export const writePairings = async (pairings: readonly Pairing[], file = configPath()) => {
  if (pairings.length === 0) {
    await rm(file, { force: true });

    return;
  }

  await mkdir(path.dirname(file), { mode: 0o700, recursive: true });
  await writeFile(file, `${JSON.stringify({ pairings }, null, 2)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
};

/** A bridge paired again replaces its earlier pairing. */
export const withPairing = (pairings: readonly Pairing[], added: Pairing) => [
  ...pairings.filter((pairing) => pairing.bridge.id !== added.bridge.id),
  added,
];

/** By name (any case) or id; with one pairing, it is the one. */
export const pickPairing = (pairings: readonly Pairing[], ref: string | undefined) => {
  if (ref === undefined) {
    return pairings.length === 1 ? (pairings[0] ?? null) : null;
  }

  const wanted = ref.trim().toLowerCase();

  return (
    pairings.find(
      ({ bridge }) => bridge.id === ref.trim() || bridge.name.toLowerCase() === wanted,
    ) ?? null
  );
};
