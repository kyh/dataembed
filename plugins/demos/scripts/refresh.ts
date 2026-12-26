import { writeFile } from "node:fs/promises";

import { runInOrder } from "@repo/contract/run-in-order";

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

/** A record a line, so a refresh reads as the records it changed. */
const written = (tables: DemoTables) =>
  `{\n${Object.entries(tables)
    .map(
      ([table, rows]) => `"${table}": [\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]`,
    )
    .join(",\n")}\n}\n`;

const asked = process.argv.slice(2);
const ids = asked.length === 0 ? [...SOURCES.keys()] : asked;

await runInOrder(ids, async (id) => {
  const read = SOURCES.get(id);

  if (read === undefined) {
    throw new Error(`No demo "${id}": ${[...SOURCES.keys()].join(", ")}`);
  }

  const tables = await read();
  await writeFile(new URL(`../src/${id}/data.json`, import.meta.url), written(tables));

  console.log(
    `  ✓ ${id}: ${Object.entries(tables)
      .map(([table, rows]) => `${String(rows.length)} ${table}`)
      .join(", ")}`,
  );
});
