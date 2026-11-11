// CI runs this after a first push: drizzle-kit can misread what it created (a `nextval(…)` default
// as serial) and fail halfway through the next push. Only the dry run's `no_changes` passes.
import { spawnSync } from "node:child_process";

import { z } from "zod";

const reportSchema = z.looseObject({ status: z.string() });

const run = spawnSync("drizzle-kit", ["push", "--explain", "--output", "json"], {
  encoding: "utf-8",
  stdio: ["ignore", "pipe", "inherit"],
});
const output = (run.stdout ?? "").trim();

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
