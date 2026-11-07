import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

const APP_URL_OF_THE_PROCESS = `
  const { APP_URL } = await import("@repo/service/auth/app-url");
  console.log(APP_URL);
`;

test("eve's process names the app's origin, not the PORT it was spawned with", async () => {
  process.env.PORT = "3147";
  // fumadocs' guard: unset, importing the config regenerates `.source` under the other test files.
  process.env._FUMADOCS_MDX = "1";
  await import("../next.config");
  const { BETTER_AUTH_URL: _unset, ...inherited } = process.env;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "--eval", APP_URL_OF_THE_PROCESS],
    { cwd: import.meta.dirname, env: { ...inherited, PORT: "62332" } },
  );
  assert.equal(stdout.trim(), "http://localhost:3147");
});
