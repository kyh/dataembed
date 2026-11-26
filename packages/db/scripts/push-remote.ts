import { parseArgs } from "node:util";

import type { Hint } from "drizzle-kit/cli";
import { push } from "drizzle-kit/cli";
import { z } from "zod";

import drizzleConfig from "../drizzle.config.ts";
import type { PushMode } from "./push-plan.ts";
import { planOf } from "./push-plan.ts";

const USAGE = "Usage: pnpm db:push-remote [--dry-run] [--unguarded] [--hints '<json>']";

let answered = false;

process.on("exit", (code) => {
  if (code !== 0 && !answered) {
    process.stderr.write("drizzle-kit stopped without an answer: is the database reachable?\n");
  }
});

const fail = (lines: string[]) => {
  answered = true;
  process.stderr.write(`${lines.join("\n")}\n`);
  process.exit(1);
};

const print = (heading: string, lines: string[]) => {
  if (lines.length > 0) {
    process.stdout.write(`${[heading, ...lines.map((line) => `  ${line}`)].join("\n")}\n`);
  }
};

const values = (() => {
  try {
    return parseArgs({
      options: {
        "dry-run": { default: false, type: "boolean" },
        hints: { type: "string" },
        unguarded: { default: false, type: "boolean" },
      },
    }).values;
  } catch (error) {
    return fail([error instanceof Error ? error.message : String(error), USAGE]);
  }
})();

const mode: PushMode = values.unguarded ? "unguarded" : "guarded";

if (mode === "unguarded" && !values["dry-run"] && !process.stdin.isTTY) {
  fail([
    "--unguarded pushes only from a terminal, never from an agent's shell or CI.",
    "`--unguarded --dry-run` plans anywhere.",
  ]);
}

const hintsSchema = z.array(z.looseObject({ type: z.string() }));

const parsedHints = (text: string) => {
  try {
    return hintsSchema.parse(JSON.parse(text));
  } catch {
    return fail(["--hints takes a JSON array of drizzle-kit hints.", USAGE]);
  }
};

const given = (() => {
  if (values.hints === undefined) {
    return [];
  }

  const parsed = parsedHints(values.hints);

  if (mode === "guarded" && parsed.some(({ type }) => type === "confirm_data_loss")) {
    return fail(["--hints confirms a data loss, which only --unguarded pushes."]);
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- drizzle-kit parses every hint with its own strict schema before it reads one, and answers a bad one with an invalid_hints error
  return parsed as Hint[];
})();

const config = new URL("../drizzle.config.ts", import.meta.url).pathname;

const dryRun = async (hints: Hint[]) => planOf(await push({ config, explain: true, hints }), mode);

const ROUNDS = 2;
const hints = [...given];
const created: string[] = [];
const losses: string[] = [];
let plan = await dryRun(hints);

for (let round = 0; round < ROUNDS && plan.kind === "answer"; round += 1) {
  hints.push(...plan.hints);
  created.push(...plan.created);
  losses.push(...plan.losses);
  // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
  plan = await dryRun(hints);
}

process.stdout.write(`Production: ${new URL(drizzleConfig.dbCredentials.url).host}\n`);

switch (plan.kind) {
  case "unchanged": {
    process.stdout.write("Its schema already matches the code.\n");
    break;
  }

  case "fail": {
    fail([`drizzle-kit's dry run failed: ${plan.reason}`]);
    break;
  }

  case "answer": {
    fail([
      "drizzle-kit asked again after its questions were answered: pass your answer with --hints.",
      ...[...plan.created, ...plan.losses].map((asked) => `  ${asked}`),
    ]);
    break;
  }

  case "refuse": {
    fail([
      mode === "guarded"
        ? "Not pushed: production's schema needs more than additions, which only the owner pushes (read `pnpm db:push-remote --unguarded --dry-run` first)."
        : "Not pushed:",
      ...plan.reasons.map((reason) => `  ${reason}`),
    ]);
    break;
  }

  case "apply": {
    print("Changes:", plan.statements);
    print("Created, not renamed (a rename is --hints):", created);
    print("Drops data in:", losses);

    if (values["dry-run"]) {
      break;
    }

    const pushed = await push({ config, hints });

    if (pushed.status === "error") {
      fail([`drizzle-kit's push failed: ${pushed.error.message ?? pushed.error.code}`]);
    }

    if (pushed.status === "missing_hints") {
      fail(["Not pushed: production changed while it was planned. Run it again."]);
    }

    const after = await dryRun([]);

    if (after.kind !== "unchanged") {
      fail(["Pushed, but a dry run still plans changes: read `pnpm db:push-remote --dry-run`."]);
    }

    process.stdout.write("Pushed. Its schema matches the code.\n");
    break;
  }

  default: {
    throw plan satisfies never;
  }
}

process.exit(0);
