import { readFile } from "node:fs/promises";

import type { BridgedLogin } from "@repo/contract/bridge/bridge-protocol";

import { readStore, savedPasswordFor } from "./config";
import { pgpassFile } from "./discover/discover";
import { parsePgpass } from "./discover/pgpass";

const pgpassEntries = async () => {
  try {
    return parsePgpass(await readFile(pgpassFile, "utf-8"));
  } catch {
    return [];
  }
};

/**
 * A login's password on this computer: the one saved with `pnpm bridge password`, else the first
 * `.pgpass` line for the target, its database and user (a `*` matching any); null when neither.
 * Read again each time, so a password saved while the bridge runs counts at once.
 */
export const passwordLookup =
  (target: { host: string; port: number }) => async (login: BridgedLogin) => {
    const { passwords } = await readStore();
    const saved = savedPasswordFor(passwords, { ...login, ...target });

    if (saved !== null) {
      return saved;
    }

    const entries = await pgpassEntries();

    const entry = entries.find(
      (found) =>
        found.host === target.host &&
        found.port === target.port &&
        (found.database === null || found.database === login.database) &&
        (found.user === null || found.user === login.user),
    );

    return entry?.password ?? null;
  };
