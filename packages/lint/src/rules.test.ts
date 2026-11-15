// Each rule runs in the real oxlint, over a fixture written to a folder of its own: what an edit
// gets is what these see.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

const PLUGIN = fileURLToPath(new URL("index.ts", import.meta.url));
const OXLINT = path.join(
  path.dirname(createRequire(import.meta.url).resolve("oxlint/package.json")),
  "bin/oxlint",
);

/** What oxlint reports of `rule` in `source`, one line per report. */
const reportsOf = async (rule: string, filename: string, source: string) => {
  const folder = await mkdtemp(path.join(tmpdir(), "dataembed-lint-"));
  try {
    const config = path.join(folder, ".oxlintrc.json");
    await writeFile(
      config,
      JSON.stringify({
        categories: { correctness: "off" },
        jsPlugins: [PLUGIN],
        rules: { [`dataembed/${rule}`]: "error" },
      }),
    );
    await writeFile(path.join(folder, filename), source);
    const { stdout } = await run(
      process.execPath,
      [OXLINT, "--config", config, "--format", "unix", filename],
      { cwd: folder },
    ).catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? "" }));
    return stdout.split("\n").filter((line) => line.includes(`dataembed(${rule})`));
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
};

const suppressionReports = (source: string) =>
  reportsOf("require-suppression-reason", "fixture.ts", source);

const effectReports = (filename: string, source: string) =>
  reportsOf("no-unexplained-effect", filename, source);

describe("dataembed/require-suppression-reason", () => {
  test("a directive with a reason passes; enabling a rule again needs none", async () => {
    const found = await suppressionReports(
      [
        "// oxlint-disable-next-line no-console -- the script reports to the terminal",
        'console.log("x");',
        "/* oxlint-disable no-console -- as above */",
        "/* oxlint-enable no-console */",
      ].join("\n"),
    );
    assert.deepEqual(found, []);
  });

  test("a directive without a reason is reported, one report each", async () => {
    const found = await suppressionReports(
      [
        "// oxlint-disable-next-line no-console",
        'console.log("x");',
        'console.log("y"); // oxlint-disable-line no-console --',
      ].join("\n"),
    );
    assert.equal(found.length, 2, found.join("\n"));
  });
});

describe("dataembed/no-unexplained-effect", () => {
  const effects = [
    'import React, { useEffect, useLayoutEffect } from "react";',
    "export const Panel = () => {",
    "  useEffect(() => undefined, []);",
    "  useLayoutEffect(() => undefined, []);",
    "  React.useInsertionEffect(() => undefined, []);",
    "  useIsoLayoutEffect(() => undefined);",
    "  return null;",
    "};",
  ].join("\n");

  test("every effect hook is reported, however it is reached", async () => {
    const found = await effectReports("panel.tsx", effects);
    assert.equal(found.length, 4, found.join("\n"));
  });

  test("an effect that says what it keeps in step passes", async () => {
    const found = await effectReports(
      "panel.tsx",
      [
        'import { useEffect } from "react";',
        "export const Panel = () => {",
        "  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the window's resize listener, while mounted",
        "  useEffect(() => undefined, []);",
        "  return null;",
        "};",
      ].join("\n"),
    );
    assert.deepEqual(found, []);
  });

  test("tests are left alone, and so is a hook that only sounds like one", async () => {
    assert.deepEqual(await effectReports("panel.test.tsx", effects), []);
    assert.deepEqual(
      await effectReports(
        "panel.tsx",
        "export const Panel = () => useEffectEvent(() => undefined);",
      ),
      [],
    );
  });
});
