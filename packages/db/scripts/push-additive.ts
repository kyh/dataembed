// `pnpm db:push-prod`: brings production's schema up to the code's when that only adds, and refuses
// anything else (`push-plan.ts`) for the owner's `pnpm db:push-remote`. `--dry-run` plans only.
import { spawnSync } from "node:child_process";

import type { CreateHint } from "./push-plan.ts";
import { planOf, reportOf } from "./push-plan.ts";

const dryRun = process.argv.includes("--dry-run");

const drizzlePush = (args: string[], hints: CreateHint[]) =>
  spawnSync(
    "drizzle-kit",
    ["push", ...args, ...(hints.length > 0 ? ["--hints", JSON.stringify(hints)] : [])],
    {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "inherit"],
    },
  );

const planned = (hints: CreateHint[]) =>
  planOf(reportOf(drizzlePush(["--explain", "--output", "json"], hints).stdout ?? ""));

const fail = (lines: string[]) => {
  process.stderr.write(`${lines.join("\n")}\n`);
  process.exit(1);
};

let hints: CreateHint[] = [];
let plan = planned(hints);
if (plan.kind === "answer") {
  ({ hints } = plan);
  plan = planned(hints);
}

switch (plan.kind) {
  case "unchanged": {
    process.stdout.write("Production's schema already matches the code.\n");
    break;
  }
  case "answer": {
    fail(["drizzle-kit asked again after every create was answered: the owner pushes this one."]);
    break;
  }
  case "refuse": {
    fail([
      "Not pushed: production's schema needs more than additions, so the owner pushes it",
      "(`pnpm db:push-remote`, reading the plan first with `--explain`).",
      ...plan.reasons.map((reason) => `  ${reason}`),
    ]);
    break;
  }
  case "apply": {
    process.stdout.write(`${["Additions:", ...plan.statements.map((s) => `  ${s}`)].join("\n")}\n`);
    if (dryRun) {
      break;
    }
    const pushed = drizzlePush([], hints);
    process.stdout.write(pushed.stdout ?? "");
    if (pushed.status !== 0) {
      fail([`drizzle-kit push exited ${String(pushed.status ?? pushed.signal)}.`]);
    }
    if (planned([]).kind !== "unchanged") {
      fail(["Pushed, but a dry run still plans changes: read `pnpm db:push-prod --dry-run`."]);
    }
    process.stdout.write("Pushed. Production's schema matches the code.\n");
    break;
  }
  default: {
    throw plan satisfies never;
  }
}
