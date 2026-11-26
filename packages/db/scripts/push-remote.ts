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

const single = z.tuple([z.string()]).readonly();
const pair = z.tuple([z.string(), z.string()]).readonly();
const triple = z.tuple([z.string(), z.string(), z.string()]).readonly();

const renamedOrCreated = <Kind extends string, Id extends z.ZodType>(kind: Kind, id: Id) =>
  [
    z.object({ from: id, kind: z.literal(kind), to: id, type: z.literal("rename") }),
    z.object({ entity: id, kind: z.literal(kind), type: z.literal("create") }),
  ] as const;

const confirmed = <Kind extends string, Id extends z.ZodType>(kind: Kind, id: Id) =>
  z.object({ entity: id, kind: z.literal(kind), type: z.literal("confirm_data_loss") });

const hintsSchema = z.array(
  z.union([
    ...renamedOrCreated("table", pair),
    ...renamedOrCreated("column", triple),
    ...renamedOrCreated("default", triple),
    ...renamedOrCreated("schema", single),
    ...renamedOrCreated("enum", pair),
    ...renamedOrCreated("sequence", pair),
    ...renamedOrCreated("view", pair),
    ...renamedOrCreated("policy", triple),
    ...renamedOrCreated("role", single),
    ...renamedOrCreated("check", triple),
    ...renamedOrCreated("index", triple),
    ...renamedOrCreated("unique", triple),
    ...renamedOrCreated("primary_key", triple),
    ...renamedOrCreated("foreign key", triple),
    confirmed("table", pair),
    confirmed("column", triple),
    confirmed("schema", single),
    confirmed("view", pair),
    confirmed("primary_key", triple),
    confirmed("add_not_null", triple),
    confirmed("add_unique", triple),
  ]),
) satisfies z.ZodType<Hint[]>;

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

  return parsed;
})();

const config = new URL("../drizzle.config.ts", import.meta.url).pathname;

const dryRun = async (hints: Hint[]) => planOf(await push({ config, explain: true, hints }), mode);

const ROUNDS = 2;
const hints = [...given];
const created: string[] = [];
const losses: string[] = [];

const planAnswered: (
  round: number,
  asked: Awaited<ReturnType<typeof dryRun>>,
) => ReturnType<typeof dryRun> = async (round, asked) => {
  if (round >= ROUNDS || asked.kind !== "answer") {
    return asked;
  }

  hints.push(...asked.hints);
  created.push(...asked.created);
  losses.push(...asked.losses);

  return await planAnswered(round + 1, await dryRun(hints));
};

const plan = await planAnswered(0, await dryRun(hints));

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
    const exhaustive: never = plan;
    throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
  }
}

process.exit(0);
