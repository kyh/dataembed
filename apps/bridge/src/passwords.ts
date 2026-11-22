import { readFile } from "node:fs/promises";

import type { LoginKey } from "@repo/contract/bridge/bridge-protocol";

import { configPath, readStore, savedPasswordFor, withPassword, writeStore } from "./config";
import { pgpassFile } from "./discover/discover";
import { parsePgpass } from "./discover/pgpass";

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
    return parsePgpass(await readFile(pgpassFile, "utf-8"));
  } catch {
    return [];
  }
};

/**
 * The bridge's own 0600 file (`file`), and `.pgpass` for a login it keeps nothing for: the first
 * line for its host and port, database and user, a `*` matching any. Read again each time, so a
 * password kept while the bridge runs counts at once.
 */
export const fileVault = (file = configPath()) =>
  ({
    keep: async (login, password) => {
      const store = await readStore(file);

      await writeStore(
        { ...store, passwords: withPassword(store.passwords, { ...login, password }) },
        file,
      );
    },
    lookup: async (login) => {
      const { passwords } = await readStore(file);
      const saved = savedPasswordFor(passwords, login);

      if (saved !== null) {
        return saved;
      }

      const entries = await pgpassEntries();

      const entry = entries.find(
        (found) =>
          found.host === login.host &&
          found.port === login.port &&
          (found.database === null || found.database === login.database) &&
          (found.user === null || found.user === login.user),
      );

      return entry?.password ?? null;
    },
  }) satisfies PasswordVault;
