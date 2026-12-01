import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { parseArgs } from "node:util";

import { postgresUrlOf } from "@repo/contract/data-source/postgres-connection";

import { appOrigin, BridgeRefusedError, claim, standing, unpair } from "./client.ts";
import { configPath, pickPairing, readStore, withPairing, writeStore } from "./config.ts";
import { discover } from "./discover/discover.ts";
import type { Found } from "./discover/found.ts";
import type { PairingAsk } from "./pairing.ts";
import { browserCommand, newPairing, pairingLink, waitForClaim } from "./pairing.ts";
import { runRelay } from "./relay.ts";

const DEFAULT_URL = "https://www.dataembed.com";
const PAIRING_WAIT_MS = 15 * 60_000;
const CLAIM_EVERY_MS = 3000;

const USAGE = `dataembed bridge: serves the databases only this computer reaches to dataembed.

  pnpm bridge                     pair this computer if it isn't, then serve its databases until Ctrl-C
      [--url <app url>]            the dataembed to pair with (default ${DEFAULT_URL})
      [--workspace <slug>]         the workspace to pair with (default: the one you used last)
      [--name <computer>]          what the workspace calls this computer (default: its host name)
      [--bypass <secret>]          a protected Vercel preview's automation bypass
  pnpm bridge pair                pair this computer with another workspace, then serve
  pnpm bridge status              what is paired here, and the data sources it serves
  pnpm bridge unpair [name]       give up a pairing (the server revokes it)
  pnpm bridge discover            the Postgres this computer seems to reach

Any database this computer reaches can be a local source: localhost, a private or VPN address,
a Tailscale name, a tunnel's local port. Its password is asked for in dataembed when the database
wants one, then kept in ${configPath()} (readable by you alone), never on dataembed's server;
~/.pgpass counts too.`;

const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};

const stamp = () => new Date().toISOString().slice(11, 19);

const computerName = () => hostname().replace(/\.local$/u, "") || "This computer";

const namedOrComputer = (name: string) => (name === "" ? computerName() : name);

const openBrowser = (url: string) => {
  const { args, file } = browserCommand(process.platform, url);

  try {
    const opened = spawn(file, args, { detached: true, shell: false, stdio: "ignore" });
    opened.once("error", () => {
      say("Open that link in your browser.");
    });
    opened.unref();
  } catch {
    say("Open that link in your browser.");
  }
};

interface PairOptions extends PairingAsk {
  bypass: string | null;
}

const pair = async (options: PairOptions) => {
  const { code, key, secret } = newPairing();
  const link = pairingLink(options, key);

  say(`Pairing ${options.name} with ${options.url}. Your code: ${code}`);
  say(`Confirm it in the page that opens (sign in as an owner or admin): ${link}`);
  say("Check that the page shows the same code before you confirm.");
  openBrowser(link);

  const pairing = await waitForClaim(
    async (typed) => await claim(options.url, typed, options.bypass),
    secret,
    {
      everyMs: CLAIM_EVERY_MS,
      waitMs: PAIRING_WAIT_MS,
    },
  );

  const store = await readStore();
  await writeStore({ ...store, pairings: withPairing(store.pairings, pairing) });
  say(`Paired "${pairing.bridge.name}" in ${pairing.workspace.name}.`);
};

const status = async () => {
  const { pairings } = await readStore();

  if (pairings.length === 0) {
    say("Nothing is paired on this computer. Run `pnpm bridge` to pair it.");

    return;
  }

  const reports = await Promise.all(
    pairings.map(async (pairing) => {
      const lines = [`${pairing.bridge.name} (${pairing.url}, ${pairing.workspace.name})`];

      try {
        const answer = await standing(pairing);

        lines.push(
          answer.dataSources.length === 0
            ? "  paired; serves no data source yet"
            : "  paired; serves:",
          ...answer.dataSources.map(
            (source) => `    ${source.name}: ${source.database} at ${source.host}:${source.port}`,
          ),
        );
      } catch (error) {
        lines.push(
          `  ${error instanceof BridgeRefusedError ? error.message : `server unreachable: ${String(error)}`}`,
        );
      }

      return lines;
    }),
  );

  for (const line of reports.flat()) {
    say(line);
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
  const stopping = new AbortController();

  const onSignal = () => {
    say(`[${stamp()}] stopping: closing every connection`);
    stopping.abort();
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  await Promise.all(
    pairings.map(async (pairing) => {
      const log = (line: string) => {
        say(`[${stamp()}] ${pairing.bridge.name}: ${line}`);
      };

      log(`serving ${pairing.workspace.name}'s local sources for ${pairing.url}`);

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

const describeFound = (found: Found) => `[${found.source}] ${found.name}: ${postgresUrlOf(found)}`;

const discoverAll = async () => {
  const { found, places } = await discover();

  for (const place of places) {
    say(`  ${place.place}: ${place.result}`);
  }

  say("");

  if (found.length === 0) {
    say("No Postgres found. Any URL this computer reaches works: paste it in dataembed.");

    return;
  }

  for (const entry of found) {
    say(`  ${describeFound(entry)}`);
  }

  say("");
  say("Add one in dataembed: Settings → Data sources → Connect, paste its URL, On a computer.");
};

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      bypass: { type: "string" },
      help: { short: "h", type: "boolean" },
      name: { type: "string" },
      url: { type: "string" },
      workspace: { type: "string" },
    },
  });

  const [command, argument] = positionals;

  const pairOptions = {
    bypass: values.bypass ?? null,
    name: namedOrComputer(values.name?.trim() ?? ""),
    url: appOrigin(values.url ?? process.env.DATAEMBED_URL ?? DEFAULT_URL),
    workspace: values.workspace,
  } satisfies PairOptions;

  switch (command) {
    case undefined: {
      if (values.help === true) {
        say(USAGE);

        return;
      }

      const { pairings } = await readStore();

      if (pairings.length === 0) {
        await pair(pairOptions);
      }

      await relayAll();
      break;
    }

    case "pair": {
      await pair(pairOptions);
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
      await discoverAll();
      break;
    }

    default: {
      say(USAGE);
      process.exitCode = 2;
    }
  }
};

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
