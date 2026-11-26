import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import { desktopRelease } from "../apps/web/src/lib/desktop-release";
import { siteConfig } from "../apps/web/src/lib/site-config";

const WAIT_MS = 20 * 60 * 1000;

const PROBES = [
  { path: "/", status: 200 },
  { path: "/docs", status: 200 },
  { path: "/auth/login", status: 200 },
  { path: "/eve/v1/health", status: 200 },
  { path: "/api/cron/agent-sweep", status: 401 },
  { path: "/desktop/latest-mac.yml", status: desktopRelease === null ? 204 : 200 },
  { path: "/download/mac", status: desktopRelease === null ? 404 : 307 },
];

const statusesSchema = z.array(
  z.looseObject({ context: z.string(), description: z.string().nullable(), state: z.string() }),
);

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf-8" }).trim();
const sha = git("rev-parse", process.argv[2] ?? "HEAD");

const repo = execFileSync(
  "gh",
  ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"],
  {
    encoding: "utf-8",
  },
).trim();

const vercelStatus = () => {
  const statuses = statusesSchema.parse(
    JSON.parse(
      execFileSync("gh", ["api", `repos/${repo}/commits/${sha}/statuses`], { encoding: "utf-8" }),
    ),
  );

  return statuses.find(({ context }) => context.startsWith("Vercel")) ?? null;
};

const deployed = async () => {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline) {
    const status = vercelStatus();

    if (status !== null && status.state !== "pending") {
      return status;
    }

    // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
    await sleep(15_000);
  }

  return null;
};

console.log(`Waiting for Vercel on ${sha.slice(0, 8)}…`);

const status = await deployed();

if (status?.state !== "success") {
  console.error(
    status === null
      ? "Vercel reported nothing in 20 minutes."
      : `Vercel: ${status.state} ${status.description ?? ""}`,
  );
  process.exit(1);
}

console.log(`Vercel: ${status.description ?? "success"}`);

let down = 0;

for (const { path, status: expected } of PROBES) {
  // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
  const response = await fetch(`${siteConfig.url}${path}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);

  const answered = response?.status ?? "no answer";
  const up = answered === expected;
  down += up ? 0 : 1;
  console.log(`${up ? "✓" : "✗"} ${path} ${answered}${up ? "" : ` (expected ${expected})`}`);
}

process.exitCode = down > 0 ? 1 : 0;
