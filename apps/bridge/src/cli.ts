import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import { formatPairingCode, normalizePairingCode } from "@repo/contract/bridge/bridge-schema";

import { appOrigin, BridgeRefusedError, claim, standing, unpair } from "./client";
import type { Pairing } from "./config";
import {
  configPath,
  pickPairing,
  readStore,
  withPairing,
  withPassword,
  writeStore,
} from "./config";
import { discover } from "./discover/discover";
import type { Found } from "./discover/found";
import { runRelay } from "./relay";

const USAGE = `dataembed bridge: relays a database only this computer reaches to dataembed.

  pnpm bridge pair <code> --url <app url>   pair with the code Settings → Data sources shows
      [--bypass <secret>]                    a protected Vercel preview's automation bypass
  pnpm bridge password [name]               save a database's password here (asked, never shown)
      [--user <user>] [--database <db>]      the login it is for; asked when left out
  pnpm bridge run                           run every pairing on this computer, until Ctrl-C
  pnpm bridge status                        what is paired here, and what the server says of it
  pnpm bridge unpair [name]                 give up a pairing (the server revokes it)
  pnpm bridge discover [--reveal <n>]       Postgres databases this computer seems to reach

The credential and passwords are kept in ${configPath()} (readable by you alone); a
password not saved there is read from ~/.pgpass. The server never holds one.`;

const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};

const stamp = () => new Date().toISOString().slice(11, 19);

const describeTarget = ({ bridge }: Pairing) => `${bridge.target.host}:${bridge.target.port}`;

const pair = async (code: string | undefined, url: string | undefined, bypass: string | null) => {
  const normalized = code === undefined ? null : normalizePairingCode(code);

  if (normalized === null || url === undefined) {
    throw new Error("Usage: pnpm bridge pair <code> --url <app url> (the code is XXXX-XXXX).");
  }

  const pairing = await claim(appOrigin(url), normalized, bypass);
  const store = await readStore();
  await writeStore({ ...store, pairings: withPairing(store.pairings, pairing) });
  say(
    `Paired "${pairing.bridge.name}" in ${pairing.workspace.name} (${formatPairingCode(normalized)}).`,
  );
  say(`It connects only to ${describeTarget(pairing)} from this computer.`);
  say("Save each database's password with `pnpm bridge password`, then `pnpm bridge run`.");
};

const status = async () => {
  const { pairings } = await readStore();

  if (pairings.length === 0) {
    say("Nothing is paired on this computer. Pair with `pnpm bridge pair <code> --url <app url>`.");

    return;
  }

  for (const pairing of pairings) {
    say(
      `${pairing.bridge.name} → ${describeTarget(pairing)} (${pairing.url}, ${pairing.workspace.name})`,
    );

    try {
      const answer = await standing(pairing);
      const sources = answer.dataSources.map(({ name }) => name);
      say(
        `  paired; data sources through it: ${sources.length === 0 ? "none yet" : sources.join(", ")}`,
      );
    } catch (error) {
      say(
        `  ${error instanceof BridgeRefusedError ? error.message : `server unreachable: ${String(error)}`}`,
      );
    }
  }
};

const unpairOne = async (ref: string | undefined) => {
  const store = await readStore();
  const { pairings } = store;
  const pairing = pickPairing(pairings, ref);

  if (pairing === null) {
    throw new Error(
      pairings.length === 0
        ? "Nothing is paired on this computer."
        : `Name the pairing to give up: ${pairings.map(({ bridge }) => bridge.name).join(", ")}.`,
    );
  }

  try {
    await unpair(pairing);
  } catch (error) {
    say(`The server didn't answer (${String(error)}): forgetting the pairing here anyway.`);
  }

  await writeStore({
    ...store,
    pairings: pairings.filter((kept) => kept.bridge.id !== pairing.bridge.id),
  });
  say(`Unpaired "${pairing.bridge.name}".`);
};

const relayAll = async () => {
  const { pairings } = await readStore();

  if (pairings.length === 0) {
    throw new Error(
      "Nothing is paired on this computer. Pair with `pnpm bridge pair <code> --url <app url>`.",
    );
  }

  const stopping = new AbortController();

  const onSignal = () => {
    say(`[${stamp()}] stopping: closing every connection`);
    stopping.abort();
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  await Promise.all(
    pairings.map(async (pairing) => {
      const log = (line: string) => say(`[${stamp()}] ${pairing.bridge.name}: ${line}`);
      log(`relaying to ${describeTarget(pairing)} for ${pairing.url}`);

      try {
        await runRelay(pairing, log, stopping.signal, {
          allowPrivateRemote: process.env.DATAEMBED_BRIDGE_ALLOW_PRIVATE_HOSTS === "true",
        });
      } catch (error) {
        log(error instanceof Error ? error.message : String(error));
      }
    }),
  );
};

const readHidden = async (question: string) => {
  const { stdin, stdout } = process;

  if (!stdin.isTTY) {
    let piped = "";

    for await (const chunk of stdin) {
      piped += String(chunk);
    }

    return piped.split(/\r?\n/u)[0] ?? "";
  }

  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  let typed = "";

  for await (const chunk of stdin) {
    const text = String(chunk);

    if (text === "\u0003") {
      stdin.setRawMode(false);
      throw new Error("Cancelled.");
    }

    if (text === "\r" || text === "\n") {
      break;
    }

    typed = text === "\u007F" ? typed.slice(0, -1) : typed + text;
  }

  stdin.setRawMode(false);
  stdin.pause();
  stdout.write("\n");

  return typed;
};

const askOnce = async (question: string, given: string | undefined) => {
  if (given !== undefined && given.trim() !== "") {
    return given.trim();
  }

  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await lines.question(question);
  lines.close();

  if (answer.trim() === "") {
    throw new Error(`${question.replace(/: $/u, "")} is required.`);
  }

  return answer.trim();
};

const savePassword = async (
  ref: string | undefined,
  login: { database: string | undefined; user: string | undefined },
) => {
  const store = await readStore();
  const pairing = pickPairing(store.pairings, ref);

  if (pairing === null) {
    throw new Error(
      store.pairings.length === 0
        ? "Nothing is paired on this computer. Pair with `pnpm bridge pair <code> --url <app url>`."
        : `Name the pairing: ${store.pairings.map(({ bridge }) => bridge.name).join(", ")}.`,
    );
  }

  const user = await askOnce("User: ", login.user);
  const database = await askOnce("Database: ", login.database);
  const password = await readHidden(`Password for ${user} on ${database}: `);

  await writeStore({
    ...store,
    passwords: withPassword(store.passwords, {
      database,
      ...pairing.bridge.target,
      password,
      user,
    }),
  });
  say(
    `Saved on this computer for ${user} on ${database} at ${describeTarget(pairing)}. The server never sees it.`,
  );
};

const describeFound = (found: Found, index: number) => {
  const who = [found.user, found.database].filter((part) => part !== null).join(" / ");
  const extra = [who, found.note].filter((part) => part !== null && part !== "").join("; ");

  return `${String(index + 1).padStart(3)}. [${found.source}] ${found.name}: ${found.host}:${found.port}${extra === "" ? "" : ` (${extra})`}`;
};

const discoverAll = async (reveal: string | undefined) => {
  const { found, places } = await discover();

  if (reveal !== undefined) {
    const picked = found[Number(reveal) - 1];

    if (picked === undefined) {
      throw new Error(
        `There is no connection ${reveal}: run \`pnpm bridge discover\` for the list.`,
      );
    }

    say(describeFound(picked, Number(reveal) - 1));
    say(`  password: ${picked.password ?? "(not saved where the bridge can read it)"}`);

    return;
  }

  for (const place of places) {
    say(`  ${place.place}: ${place.result}`);
  }

  say("");

  if (found.length === 0) {
    say("No Postgres found. Pair with the host and port your tools use to connect.");

    return;
  }

  for (const [index, entry] of found.entries()) {
    say(describeFound(entry, index));
  }

  say("");
  say("Pair a bridge with one of these hosts and ports (Settings → Data sources → Pair a bridge).");
  say("Passwords are never shown: `pnpm bridge discover --reveal <n>` prints the one you pick.");
};

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { short: "h", type: "boolean" },
      bypass: { type: "string" },
      database: { type: "string" },
      reveal: { type: "string" },
      url: { type: "string" },
      user: { type: "string" },
    },
  });

  const [command, argument] = positionals;

  switch (command) {
    case "pair": {
      await pair(argument, values.url, values.bypass ?? null);
      break;
    }

    case "password": {
      await savePassword(argument, { database: values.database, user: values.user });
      break;
    }

    case "run": {
      await relayAll();
      break;
    }

    case "status": {
      await status();
      break;
    }

    case "unpair": {
      await unpairOne(argument);
      break;
    }

    case "discover": {
      await discoverAll(values.reveal);
      break;
    }

    default: {
      say(USAGE);
      process.exitCode = command === undefined || values.help === true ? 0 : 2;
    }
  }
};

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
