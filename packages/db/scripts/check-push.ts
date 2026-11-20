import { push } from "drizzle-kit/cli";

const report = await push({
  config: new URL("../drizzle.config.ts", import.meta.url).pathname,
  explain: true,
});

if (report.status === "no_changes") {
  process.stdout.write("Schema push is idempotent: a second push changes nothing.\n");
} else {
  process.stderr.write(
    [
      `A second schema push would not be a no-op (status ${report.status}).`,
      "What it planned:",
      JSON.stringify(report, null, 2),
      "",
    ].join("\n"),
  );
}

process.exit(report.status === "no_changes" ? 0 : 1);
