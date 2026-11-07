import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { z } from "zod";

const run = promisify(execFile);

const APP_URL_OF_THE_PROCESS = `
  const { APP_URL } = await import("@repo/service/auth/app-url");
  console.log(APP_URL);
`;

/** What the `start:eve` script of this package runs, with `pnpm with-env` and eve stubbed on PATH. */
const startEve = async (env: Record<string, string>) => {
  const packageJson = await readFile(path.join(import.meta.dirname, "../package.json"), "utf-8");
  const { scripts } = z
    .object({ scripts: z.object({ "start:eve": z.string() }) })
    .parse(JSON.parse(packageJson));
  const {
    APP_ORIGIN: _origin,
    EVE_NEXT_PRODUCTION_PORT: _eveUnset,
    PORT: _portUnset,
    ...inherited
  } = process.env;
  const stubs = await mkdtemp(path.join(tmpdir(), "start-eve-"));
  try {
    await writeFile(path.join(stubs, "pnpm"), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
    await writeFile(path.join(stubs, "eve"), '#!/bin/sh\necho "$NODE_ENV $APP_ORIGIN $*"\n', {
      mode: 0o755,
    });
    const { stdout } = await run("sh", ["-c", scripts["start:eve"]], {
      env: { ...inherited, ...env, PATH: `${stubs}:${process.env.PATH ?? ""}` },
    });
    return stdout.trim();
  } finally {
    await rm(stubs, { force: true, recursive: true });
  }
};

/** The loopback port `next build` writes into the `/eve/v1/*` proxy under `withEve`. */
const portNextBuildProxiesTo = async (setting: string) => {
  process.env.EVE_NEXT_PRODUCTION_ORIGIN = "";
  process.env.EVE_NEXT_PRODUCTION_PORT = setting;
  process.env._FUMADOCS_MDX = "1";
  const { default: config } = await import("../next.config");
  const { rewrites } = await config(PHASE_PRODUCTION_BUILD, {
    defaultConfig: Promise.resolve({}),
  });
  const destination = /http:\/\/127\.0\.0\.1:(?<port>\d+)\/eve\/v1/u.exec(
    JSON.stringify(await rewrites?.()),
  );
  assert.ok(destination?.groups, "`next build` proxies eve to a loopback port");
  return destination.groups.port;
};

test("eve's process names the app's origin, not the PORT it was spawned with", async () => {
  process.env.PORT = "3147";
  // fumadocs' guard: unset, importing the config regenerates `.source` under the other test files.
  process.env._FUMADOCS_MDX = "1";
  await import("../next.config");
  const { BETTER_AUTH_URL: _unset, ...inherited } = process.env;
  const { stdout } = await run(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "--eval", APP_URL_OF_THE_PROCESS],
    { cwd: import.meta.dirname, env: { ...inherited, PORT: "62332" } },
  );
  assert.equal(stdout.trim(), "http://localhost:3147");
});

test("`start:eve` serves eve on the port `next build` proxies to, naming the app's origin", async () => {
  for (const setting of ["", "5050"]) {
    assert.equal(
      await startEve({ EVE_NEXT_PRODUCTION_PORT: setting, PORT: "3147" }),
      `production http://localhost:3147 start --host 127.0.0.1 --port ${await portNextBuildProxiesTo(setting)}`,
    );
  }
});

test("`start:eve` keeps an origin it's given, and otherwise takes Next's default port", async () => {
  const given = await startEve({ APP_ORIGIN: "https://crm.example.com", PORT: "3147" });
  assert.match(given, /^production https:\/\/crm\.example\.com start /u);
  assert.match(await startEve({}), /^production http:\/\/localhost:3000 start /u);
});

test("`start:eve` runs eve in production whatever it inherits, as `next start` does the app", async () => {
  assert.match(await startEve({ NODE_ENV: "development" }), /^production /u);
});
