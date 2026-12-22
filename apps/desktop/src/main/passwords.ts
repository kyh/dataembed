import type { PasswordVault } from "@repo/bridge/passwords";
import { withPgpass } from "@repo/bridge/passwords";
import { readPrivate, removePrivate, writePrivate } from "@repo/bridge/private-file";
import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";
import { z } from "zod";

/** What seals a file's bytes: Electron's safeStorage, whose key the Keychain holds on a Mac. */
export interface Sealer {
  available: () => Promise<boolean>;
  open: (sealed: Buffer) => Promise<string>;
  seal: (text: string) => Promise<Buffer>;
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

    try {
      const text = bytes.toString("utf-8").startsWith("{")
        ? bytes.toString("utf-8")
        : await sealer.open(bytes);

      return keptSchema.parse(JSON.parse(text));
    } catch (error) {
      throw new Error("This Mac's kept passwords can't be read, so none was replaced.", {
        cause: error,
      });
    }
  };

  const write = async (kept: Record<string, string>) => {
    const text = JSON.stringify(kept);

    await writePrivate(file, (await sealer.available()) ? await sealer.seal(text) : text);
  };

  let writing: Promise<unknown> = Promise.resolve();

  const vault = withPgpass({
    keep: async (login, password) => {
      const kept = writing.then(async () => {
        await write({ ...(await read()), [keyOf(login)]: password });

        return null;
      });

      writing = kept.catch(() => null);
      await kept;
    },
    lookup: async (login) => {
      try {
        const kept = await read();

        return kept[keyOf(login)] ?? null;
      } catch (error) {
        console.error("[desktop] could not read the kept passwords", error);

        return null;
      }
    },
  }) satisfies PasswordVault;

  return {
    ...vault,
    forget: async () => {
      await removePrivate(file);
    },
  };
};
