/**
 * Fails when `drizzle-kit push` would change the database POSTGRES_URL points at. CI runs it right
 * after pushing the schema to a fresh database, so a schema whose second push isn't a no-op is
 * caught before a database that is pushed again breaks: drizzle-kit can misread what it created
 * (it reads a `nextval(…)` column default as a serial column, plans to drop a sequence that
 * doesn't exist, and fails halfway, after dropping the default).
 *
 * It runs push's dry run, `drizzle-kit push --explain --output json`, which prints one JSON line:
 * `{"status":"no_changes"}` passes; planned statements (`"ok"`), unanswered prompts
 * (`"missing_hints"`), a failed run or output that isn't that line fail, with what was planned.
 */
import { spawnSync } from "node:child_process";

import { z } from "zod";

const reportSchema = z.looseObject({ status: z.string() });

const run = spawnSync("drizzle-kit", ["push", "--explain", "--output", "json"], {
  encoding: "utf-8",
  stdio: ["ignore", "pipe", "inherit"],
});
const output = (run.stdout ?? "").trim();

/** What the dry run reported: its last line that is a JSON object (null when there is none). */
const report = (() => {
  const line = output
    .split("\n")
    .map((text) => text.trim())
    .findLast((text) => text.startsWith("{"));
  if (line === undefined) {
    return null;
  }
  try {
    const parsed = reportSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
})();

if (run.status === 0 && report?.status === "no_changes") {
  process.stdout.write("Schema push is idempotent: a second push changes nothing.\n");
} else {
  process.stderr.write(
    [
      `A second schema push would not be a no-op (drizzle-kit exited ${String(run.status ?? run.signal)}, status ${report?.status ?? "unknown"}).`,
      "What it planned:",
      report ? JSON.stringify(report, null, 2) : output || "(no output)",
      "",
    ].join("\n"),
  );
  process.exitCode = 1;
}
