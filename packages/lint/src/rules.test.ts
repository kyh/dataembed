import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const PLUGIN = fileURLToPath(new URL("index.ts", import.meta.url));

const OXLINT = path.join(
  path.dirname(createRequire(import.meta.url).resolve("oxlint/package.json")),
  "bin/oxlint",
);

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

    const { stdout } = spawnSync(
      process.execPath,
      [OXLINT, "--config", config, "--format", "unix", filename],
      { cwd: folder, encoding: "utf-8" },
    );

    return stdout.split("\n").filter((line) => line.includes(`dataembed(${rule})`));
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
};

const suppressionReports = async (source: string) =>
  await reportsOf("require-suppression-reason", "fixture.ts", source);

const effectReports = async (filename: string, source: string) =>
  await reportsOf("no-unexplained-effect", filename, source);

describe("dataembed/require-suppression-reason", async () => {
  const reasoned = await suppressionReports(
    [
      "// oxlint-disable-next-line no-console -- the script reports to the terminal",
      'console.log("x");',
      "/* oxlint-disable no-console -- as above */",
      "/* oxlint-enable no-console */",
    ].join("\n"),
  );

  test("a directive with a reason passes; enabling a rule again needs none", () => {
    assert.deepEqual(reasoned, []);
  });

  const unreasoned = await suppressionReports(
    [
      "// oxlint-disable-next-line no-console",
      'console.log("x");',
      'console.log("y"); // oxlint-disable-line no-console --',
    ].join("\n"),
  );

  test("a directive without a reason is reported, one report each", () => {
    assert.equal(unreasoned.length, 2, unreasoned.join("\n"));
  });
});

describe("dataembed/no-unexplained-effect", async () => {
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

  const unexplained = await effectReports("panel.tsx", effects);

  test("every effect hook is reported, however it is reached", () => {
    assert.equal(unexplained.length, 4, unexplained.join("\n"));
  });

  const explained = await effectReports(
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

  test("an effect that says what it keeps in step passes", () => {
    assert.deepEqual(explained, []);
  });

  const inTest = await effectReports("panel.test.tsx", effects);

  const soundsAlike = await effectReports(
    "panel.tsx",
    "export const Panel = () => useEffectEvent(() => undefined);",
  );

  test("tests are left alone, and so is a hook that only sounds like one", () => {
    assert.deepEqual(inTest, []);
    assert.deepEqual(soundsAlike, []);
  });
});

describe("dataembed/no-auth-fetch-options", async () => {
  const fetchOptions = await reportsOf(
    "no-auth-fetch-options",
    "fixture.ts",
    [
      "authClient.signOut({ fetchOptions: { throw: true } });",
      "authClient.emailOtp.verifyEmail({ email, fetchOptions: {}, otp });",
      "authClient.signOut();",
      "otherClient.signOut({ fetchOptions: {} });",
    ].join("\n"),
  );

  test("a call's own fetchOptions is reported at any depth; a plain call and another client pass", () => {
    assert.equal(fetchOptions.length, 2, fetchOptions.join("\n"));
  });
});

describe("dataembed/no-server-actions", async () => {
  const directives = await reportsOf(
    "no-server-actions",
    "fixture.ts",
    [
      '"use server";',
      'export const save = async () => { "use server"; };',
      'export const words = "use server";',
    ].join("\n"),
  );

  test("the directive is reported on a module and in a function; the words alone pass", () => {
    assert.equal(directives.length, 2, directives.join("\n"));
  });
});

describe("dataembed/rls-tables", async () => {
  const tables = await reportsOf(
    "rls-tables",
    "fixture.ts",
    ['snakeCase.table("a", {});', 'pgTable("b", {});', 'snakeCase.table.withRLS("c", {});'].join(
      "\n",
    ),
  );

  test("a bare table is reported; one with withRLS passes", () => {
    assert.equal(tables.length, 2, tables.join("\n"));
  });
});
