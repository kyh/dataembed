import { zstdDecompressSync } from "node:zlib";

import { parquetReadObjects } from "hyparquet";
import { z } from "zod";

import type { DemoTables } from "../source.ts";
import { fetchBytes, isPresent, titled } from "../source.ts";

const CHANGELOG_URL =
  "https://s3.us-west-2.amazonaws.com/pudl.catalyst.coop/stable/core_eia860m__changelog_generators.parquet";

const LEAST_MW = 300;

const STAGES = new Map([
  ["L", "permits_pending"],
  ["OP", "operating"],
  ["P", "planned"],
  ["T", "approved"],
  ["TS", "completed"],
  ["U", "under_construction"],
  ["V", "over_half_built"],
]);

const TECHNOLOGIES = new Map([
  ["Batteries", "battery"],
  ["Natural Gas Fired Combined Cycle", "gas"],
  ["Natural Gas Fired Combustion Turbine", "gas"],
  ["Nuclear", "nuclear"],
  ["Offshore Wind Turbine", "offshore_wind"],
  ["Onshore Wind Turbine", "wind"],
  ["Solar Photovoltaic", "solar"],
]);

const isoDay = z
  .date()
  .transform((date) => date.toISOString().slice(0, 10))
  .nullish();

const whole = z.union([z.bigint(), z.number()]).transform(Number);

const changeSchema = z.object({
  balancing_authority_code_eia: z.string().nullish(),
  capacity_mw: z.number().nullish(),
  county: z.string().nullish(),
  current_planned_generator_operating_date: isoDay,
  generator_id: z.string(),
  generator_operating_date: isoDay,
  latitude: z.number().nullish(),
  longitude: z.number().nullish(),
  operational_status_code: z.string().nullish(),
  plant_id_eia: whole,
  plant_name_eia: z.string().nullish(),
  report_date: isoDay,
  state: z.string().nullish(),
  technology_description: z.string().nullish(),
  utility_id_eia: whole.nullish(),
  utility_name_eia: z.string().nullish(),
  valid_until_date: isoDay,
});

const changeOf = (change: z.infer<typeof changeSchema>) => ({
  ...change,
  key: `${String(change.plant_id_eia)}-${change.generator_id}`,
  onlineOn: change.current_planned_generator_operating_date ?? change.generator_operating_date,
  reportedOn: change.report_date ?? "",
  stage: STAGES.get(change.operational_status_code ?? "") ?? null,
});

type Change = ReturnType<typeof changeOf>;

const countyOf = (county: string | null | undefined) => {
  if (!isPresent(county)) {
    return null;
  }

  return county === county.toUpperCase() ? titled(county) : county;
};

const REPORT_MONTH = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

const stepsOf = (changes: readonly Change[]) =>
  changes.filter((change, at) => {
    const before = changes[at - 1];

    return (
      change.stage !== null &&
      (before === undefined || before.stage !== change.stage || before.onlineOn !== change.onlineOn)
    );
  });

/**
 * The US Energy Information Administration's Form EIA-860M, every monthly change of each generator,
 * as Catalyst Cooperative's PUDL publishes it: https://docs.catalyst.coop/pudl/. The units of 300 MW
 * or more still planned or being built, and those that came online in the latest report's year. An
 * update is a report that changed a unit's stage or date.
 */
export const powerProjects = async () => {
  const file = await fetchBytes(CHANGELOG_URL);

  const read = await parquetReadObjects({
    columns: Object.keys(changeSchema.shape),
    compressors: { ZSTD: (input) => new Uint8Array(zstdDecompressSync(input)) },
    file,
  });

  const changes = z
    .array(changeSchema)
    .parse(read)
    .map(changeOf)
    .toSorted((a, b) => a.reportedOn.localeCompare(b.reportedOn));

  const lastReport = changes.at(-1)?.reportedOn ?? "";
  const histories = Map.groupBy(changes, (change) => change.key);

  const shown = [...histories.values()].flatMap((history) => {
    const now = history.at(-1);

    if (
      now === undefined ||
      now.stage === null ||
      (now.valid_until_date ?? "") <= lastReport ||
      (now.capacity_mw ?? 0) < LEAST_MW ||
      !TECHNOLOGIES.has(now.technology_description ?? "") ||
      (now.stage === "operating" &&
        (now.generator_operating_date ?? "") < `${lastReport.slice(0, 4)}-01-01`)
    ) {
      return [];
    }

    return [{ history, now, steps: stepsOf(history) }];
  });

  const plants = Map.groupBy(shown, ({ now }) => now.plant_name_eia);

  const nameOf = (now: Change) => {
    const name = (now.plant_name_eia ?? "").replaceAll(/\s+/gu, " ").trim();

    return (plants.get(now.plant_name_eia)?.length ?? 0) > 1
      ? `${name}, unit ${now.generator_id}`
      : name;
  };

  const developers = new Map(
    shown.flatMap(({ now }) =>
      isPresent(now.utility_id_eia)
        ? [[now.utility_id_eia, { id: now.utility_id_eia, name: now.utility_name_eia ?? "" }]]
        : [],
    ),
  );

  const projects = shown.map(({ now, steps }) => ({
    capacity_mw: now.capacity_mw ?? null,
    county: countyOf(now.county),
    developer: now.utility_id_eia ?? null,
    first_online_on: steps[0]?.onlineOn ?? null,
    first_reported_on: steps[0]?.reportedOn ?? null,
    grid: now.balancing_authority_code_eia ?? null,
    id: now.key,
    latitude: now.latitude ?? null,
    longitude: now.longitude ?? null,
    name: nameOf(now),
    online_on: now.onlineOn ?? null,
    stage: now.stage,
    state: now.state ?? null,
    technology: TECHNOLOGIES.get(now.technology_description ?? "") ?? null,
  }));

  return {
    developers: [...developers.values()].toSorted((a, b) => a.name.localeCompare(b.name)),
    projects: projects.toSorted((a, b) => a.name.localeCompare(b.name)),
    project_updates: shown.flatMap(({ now, steps }) =>
      steps.map((step) => ({
        id: `${now.key}-${step.reportedOn.slice(0, 7)}`,
        name: REPORT_MONTH.format(new Date(step.reportedOn)),
        online_on: step.onlineOn ?? null,
        project: now.key,
        reported_on: step.reportedOn,
        stage: step.stage,
      })),
    ),
  } satisfies DemoTables;
};
