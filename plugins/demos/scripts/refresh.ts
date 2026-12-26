import { readFile, writeFile } from "node:fs/promises";

import { runInOrder } from "@repo/contract/run-in-order";
import { z } from "zod";

import type { DemoTables } from "./source.ts";
import { cityRequests } from "./sources/city-requests.ts";
import { foodRecalls } from "./sources/food-recalls.ts";
import { powerProjects } from "./sources/power-projects.ts";
import { spaceLaunches } from "./sources/space-launches.ts";
import { startupAwards } from "./sources/startup-awards.ts";
import { worldEconomy } from "./sources/world-economy.ts";

const SOURCES = new Map<string, () => Promise<DemoTables>>([
  ["city-requests", cityRequests],
  ["food-recalls", foodRecalls],
  ["power-projects", powerProjects],
  ["space-launches", spaceLaunches],
  ["startup-awards", startupAwards],
  ["world-economy", worldEconomy],
]);

const written = (tables: DemoTables) =>
  `{\n${Object.entries(tables)
    .map(
      ([table, rows]) => `"${table}": [\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]`,
    )
    .join(",\n")}\n}\n`;

const snapshotSchema = z.record(z.string(), z.array(z.unknown()));

const assertWhole = (
  id: string,
  before: z.infer<typeof snapshotSchema>,
  tables: Readonly<DemoTables>,
) => {
  for (const [table, rows] of Object.entries(tables)) {
    const had = before[table]?.length ?? 0;

    if (rows.length === 0 || rows.length < had / 2) {
      throw new Error(
        `${id}: ${table} went from ${String(had)} rows to ${String(rows.length)}. Check its source before keeping that.`,
      );
    }
  }
};

const asked = process.argv.slice(2);
const ids = asked.length === 0 ? [...SOURCES.keys()] : asked;

await runInOrder(ids, async (id) => {
  const read = SOURCES.get(id);

  if (read === undefined) {
    throw new Error(`No demo "${id}": ${[...SOURCES.keys()].join(", ")}`);
  }

  const file = new URL(`../src/${id}/data.json`, import.meta.url);
  const [before, tables] = await Promise.all([readFile(file, "utf-8"), read()]);
  assertWhole(id, snapshotSchema.parse(JSON.parse(before)), tables);
  await writeFile(file, written(tables));

  console.log(
    `  ✓ ${id}: ${Object.entries(tables)
      .map(([table, rows]) => `${String(rows.length)} ${table}`)
      .join(", ")}`,
  );
});
