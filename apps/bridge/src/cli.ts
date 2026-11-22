import { parseArgs } from "node:util";

import { formatPairingCode, normalizePairingCode } from "@repo/contract/bridge/bridge-schema";

import { appOrigin, BridgeRefusedError, claim, standing, unpair } from "./client";
import type { Pairing } from "./config";
import { configPath, pickPairing, readPairings, withPairing, writePairings } from "./config";
import { discover } from "./discover/discover";
import type { Found } from "./discover/found";
import { runRelay } from "./relay";

const USAGE = `dataembed bridge: relays a database only this computer reaches to dataembed.

  pnpm bridge pair <code> --url <app url>   pair with the code Settings → Data sources shows
      [--bypass <secret>]                    a protected Vercel preview's automation bypass
  pnpm bridge run                           relay every pairing on this computer, until Ctrl-C
  pnpm bridge status                        what is paired here, and what the server says of it
  pnpm bridge unpair [name]                 give up a pairing (the server revokes it)
  pnpm bridge discover [--reveal <n>]       Postgres databases this computer seems to reach

The credential is kept in ${configPath()} (readable by you alone).`;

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
  await writePairings(withPairing(await readPairings(), pairing));
  say(
    `Paired "${pairing.bridge.name}" in ${pairing.workspace.name} (${formatPairingCode(normalized)}).`,
  );
  say(`It connects only to ${describeTarget(pairing)} from this computer.`);
  say("Run `pnpm bridge run` to start relaying.");
};

const status = async () => {
  const pairings = await readPairings();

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
  const pairings = await readPairings();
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

  await writePairings(pairings.filter((kept) => kept.bridge.id !== pairing.bridge.id));
  say(`Unpaired "${pairing.bridge.name}".`);
};

const relayAll = async () => {
  const pairings = await readPairings();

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
        await runRelay(pairing, log, stopping.signal);
      } catch (error) {
        log(error instanceof Error ? error.message : String(error));
      }
    }),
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
      reveal: { type: "string" },
      url: { type: "string" },
    },
  });

  const [command, argument] = positionals;

  switch (command) {
    case "pair": {
      await pair(argument, values.url, values.bypass ?? null);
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
