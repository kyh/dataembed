import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import { z } from "zod";

import { bridgeEnv } from "./env.ts";
import type { BridgeEnv } from "./env.ts";

/** A pairing as a computer keeps it: the credential its bridge relays with, and whose it is. */
export const pairingSchema = z.object({
  bypass: z.string().nullable().default(null),
  bridge: z.object({ id: z.string(), name: z.string() }),
  token: z.string(),
  url: z.string(),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type Pairing = z.infer<typeof pairingSchema>;

const savedPasswordSchema = z.object({
  database: z.string(),
  host: z.string(),
  password: z.string(),
  port: z.number().int(),
  user: z.string(),
});

/** A database's password, kept on this computer for one login: the server never holds it. */
export type SavedPassword = z.infer<typeof savedPasswordSchema>;

const storeSchema = z.object({
  pairings: z.array(pairingSchema),
  passwords: z.array(savedPasswordSchema).default([]),
});

/** Every pairing on this computer, and the passwords its databases sign in with. */
export type Store = z.infer<typeof storeSchema>;

interface Places {
  env: BridgeEnv;
  home: string;
  platform: NodeJS.Platform;
}

const here: Places = { env: bridgeEnv(), home: homedir(), platform: process.platform };

/**
 * One file per computer user, readable by them alone (0600 in a 0700 folder; on Windows, the
 * profile's own ACL): macOS's Application Support, Windows' %APPDATA%, else $XDG_CONFIG_HOME.
 * `DATAEMBED_BRIDGE_CONFIG` names another.
 */
export const configPath = ({ env, home, platform }: Places = here) => {
  if (env.DATAEMBED_BRIDGE_CONFIG !== undefined) {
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

export const readStore = async (file = configPath()) => {
  let text: string;

  try {
    text = await readFile(file, "utf-8");
  } catch (error) {
    if (missingFile.safeParse(error).success) {
      return { pairings: [], passwords: [] } satisfies Store;
    }

    throw error;
  }

  return storeSchema.parse(JSON.parse(text));
};

/** Gone once it holds nothing. */
export const writeStore = async (store: Store, file = configPath()) => {
  if (store.pairings.length === 0 && store.passwords.length === 0) {
    await rm(file, { force: true });

    return;
  }

  await mkdir(path.dirname(file), { mode: 0o700, recursive: true });
  await writeFile(file, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
};

const sameLogin = (a: LoginKey, b: LoginKey) =>
  a.host === b.host && a.port === b.port && a.database === b.database && a.user === b.user;

/** A password saved again replaces the one saved for that login. */
export const withPassword = (passwords: readonly SavedPassword[], added: SavedPassword) => [
  ...passwords.filter((saved) => !sameLogin(saved, added)),
  added,
];

export const savedPasswordFor = (passwords: readonly SavedPassword[], login: LoginKey) =>
  passwords.find((saved) => sameLogin(saved, login))?.password ?? null;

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
