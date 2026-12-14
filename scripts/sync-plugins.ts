import { readFileSync, writeFileSync } from "node:fs";

import { z } from "zod";

import { bundleEntries, pluginDirs } from "../packages/bundled-plugins/src/discovery.ts";

const root = new URL("../packages/bundled-plugins/", import.meta.url);
const file = new URL("package.json", root);

const pkg = z.record(z.string(), z.json()).parse(JSON.parse(readFileSync(file, "utf-8")));

const shared = Object.entries(z.record(z.string(), z.string()).parse(pkg.dependencies)).filter(
  ([name]) => !name.startsWith("@repo/plugin-") || name === "@repo/plugin-sdk",
);

const plugins = pluginDirs.map((id) => [`@repo/plugin-${id}`, "workspace:^"] as const);

for (const entry of ["manifest", "app", "server"] as const) {
  writeFileSync(new URL(`src/${entry}.generated.ts`, root), bundleEntries(entry));
}

pkg.dependencies = Object.fromEntries(
  [...shared, ...plugins].toSorted(([a], [b]) => a.localeCompare(b)),
);

writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
