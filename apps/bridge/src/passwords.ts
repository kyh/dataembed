import { readFile } from "node:fs/promises";

import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";

import { configPath, readStore, savedPasswordFor, withPassword, writeStore } from "./config.ts";
import { pgpassFile } from "./discover/discover.ts";
import { pgpassLines, pgpassPasswordFor } from "./discover/pgpass.ts";

/**
 * Where this computer keeps its databases' passwords: `lookup` finds a login's, null when there is
 * none; `keep` saves one the server handed over, replacing the one kept for that login.
 */
export interface PasswordVault {
  keep: (login: LoginKey, password: string) => Promise<void>;
  lookup: (login: LoginKey) => Promise<string | null>;
}

const pgpassEntries = async () => {
  try {
    return pgpassLines(await readFile(pgpassFile, "utf-8"));
  } catch {
    return [];
  }
};

/** `kept`, and `.pgpass` for a login it keeps nothing for, read again each time. */
export const withPgpass = (kept: PasswordVault) =>
  ({
    keep: async (login, password) => {
      await kept.keep(login, password);
    },
    lookup: async (login) => {
      const password = await kept.lookup(login);

      return password ?? pgpassPasswordFor(await pgpassEntries(), login);
    },
  }) satisfies PasswordVault;

/**
 * The bridge's own 0600 file (`file`), and `.pgpass` for a login it keeps nothing for: the first
 * line for its host, port, database and user, a `*` in any of them matching any, as libpq reads it.
 * Read again each time, so a password kept while the bridge runs counts at once.
 */
export const fileVault = (file = configPath()) =>
  withPgpass({
    keep: async (login, password) => {
      const store = await readStore(file);

      await writeStore(
        { ...store, passwords: withPassword(store.passwords, { ...login, password }) },
        file,
      );
    },
    lookup: async (login) => {
      const { passwords } = await readStore(file);

      return savedPasswordFor(passwords, login);
    },
  });
