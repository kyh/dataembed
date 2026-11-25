import type { PasswordVault } from "@repo/bridge/passwords";
import { withPgpass } from "@repo/bridge/passwords";
import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import { z } from "zod";

import { readPrivate, removePrivate, writePrivate } from "./private-file";

/** What seals a file's bytes: Electron's safeStorage, whose key the Keychain holds on a Mac. */
export interface Sealer {
  available: () => boolean;
  open: (sealed: Buffer) => string;
  seal: (text: string) => Buffer;
}

const keptSchema = z.record(z.string(), z.string());

const keyOf = (login: LoginKey) =>
  JSON.stringify([login.host, login.port, login.database, login.user]);

/**
 * The passwords the server hands over, one per login, in one file of the app's own folder, sealed
 * with `sealer` where the system offers a key for it, else readable by this user alone; then
 * `.pgpass`, as the command-line bridge reads it.
 */
export const sealedVault = (file: string, sealer: Sealer) => {
  const read = async () => {
    const bytes = await readPrivate(file);

    if (bytes === null) {
      return {};
    }

    const text = sealer.available() ? sealer.open(bytes) : bytes.toString("utf-8");

    return keptSchema.parse(JSON.parse(text));
  };

  const write = async (kept: Record<string, string>) => {
    const text = JSON.stringify(kept);

    await writePrivate(file, sealer.available() ? sealer.seal(text) : text);
  };

  const vault = withPgpass({
    keep: async (login, password) => {
      await write({ ...(await read()), [keyOf(login)]: password });
    },
    lookup: async (login) => {
      const kept = await read();

      return kept[keyOf(login)] ?? null;
    },
  }) satisfies PasswordVault;

  return { ...vault, forget: async () => await removePrivate(file) };
};
