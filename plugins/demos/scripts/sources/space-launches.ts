import { monthStart } from "../../src/days.ts";
import type { DemoTables } from "../source.ts";
import { fetchText, isPresent } from "../source.ts";

const CATALOG = "https://planet4589.org/space/gcat/tsv";

const tableOf = (tsv: string) => {
  const [header = "", ...lines] = tsv.split("\n");
  const columns = header.replace(/^#/u, "").split("\t");

  return lines
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const cells = line.split("\t");

      return new Map(
        columns.flatMap((column, at) => {
          const cell = cells[at]?.trim() ?? "";

          return cell === "" || cell === "-" ? [] : [[column, cell] as const];
        }),
      );
    });
};

type Row = ReturnType<typeof tableOf>[number];

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

const instantOf = (written: string) => {
  const [year = "", month = "", day = "", time = "0000"] = written
    .replaceAll("?", "")
    .split(/\s+/u);

  const at = MONTHS.indexOf(month) + 1;

  return `${year}-${String(at).padStart(2, "0")}-${day.padStart(2, "0")}T${time.slice(0, 2)}:${time.slice(2, 4)}:00Z`;
};

const COUNTRIES = new Map([
  ["D", "DE"],
  ["F", "FR"],
  ["GUF", "GF"],
  ["I", "IT"],
  ["I-ESA", "IT"],
  ["J", "JP"],
  ["N", "NO"],
  ["TTPI", "MH"],
  ["UK", "GB"],
]);

const countryOf = (code: string | undefined) =>
  code === undefined ? null : (COUNTRIES.get(code) ?? code);

const nameOf = (row: Row | undefined) =>
  row?.get("ShortEName") ?? row?.get("EName") ?? row?.get("ShortName") ?? row?.get("Name") ?? null;

const OPERATOR_NAMES = new Map([
  ["CACL", "CASC Commercial Rocket"],
  ["CALT", "CALT (Long March)"],
  ["IRGC", "Iran's Revolutionary Guard"],
  ["ISRO", "ISRO (India)"],
  ["MHI", "Mitsubishi Heavy Industries"],
  ["NG", "Northrop Grumman"],
  ["NGIS SSG", "Northrop Grumman"],
  ["SAST", "SAST (Long March)"],
  ["ULA", "United Launch Alliance"],
  ["ULA Decatur", "United Launch Alliance"],
]);

const operatorNameOf = (row: Row | undefined) => {
  const english = row?.get("ShortEName") ?? row?.get("EName");
  const short = row?.get("ShortName");

  const name = english !== undefined && english.length <= 40 ? english : (short ?? english ?? null);

  return name === null ? null : (OPERATOR_NAMES.get(name) ?? name);
};

const ORBITS = new Map([
  ["EEO", "high"],
  ["GEO", "geostationary"],
  ["GTO", "geostationary"],
  ["ISS", "space_station"],
  ["LEO", "low"],
  ["LSS", "space_station"],
  ["MEO", "medium"],
  ["MOL", "high"],
  ["MTO", "medium"],
  ["SSO", "sun_synchronous"],
  ["STO", "geostationary"],
]);

const outcomeOf = (code: string) => {
  if (/\d/u.test(code)) {
    return "partial";
  }

  return code === "OS" ? "success" : "failure";
};

const namedOnce = (
  codes: readonly string[],
  rows: ReadonlyMap<string, Row>,
  nameIn: (row: Row | undefined) => string | null,
) => {
  const byName = new Map<string, string>();

  return new Map(
    codes.map((code) => {
      const name = nameIn(rows.get(code)) ?? code;
      const first = byName.get(name) ?? code;
      byName.set(name, first);

      return [code, first] as const;
    }),
  );
};

const agencyOf = (row: Row) => (row.get("Agency") ?? "").split("/")[0] ?? "";

const dayOf = (row: Row) => instantOf(row.get("Launch_Date") ?? "").slice(0, 10);

const siteOf = (row: Row) => row.get("Launch_Site") ?? "";

const used = (ids: readonly (string | null)[]) =>
  [...new Set(ids.filter(isPresent))].toSorted((a, b) => (a < b ? -1 : 1));

const isStarship = (row: Row) => (row.get("LV_Type") ?? "").startsWith("Starship");

/**
 * Jonathan McDowell's General Catalog of Artificial Space Objects, its orbital launches of the
 * last one's month and the 35 before it: https://planet4589.org/space/gcat. Its launch code is `OS` for reaching orbit, `OF`
 * or `OE` (lost on the pad) for not, and a digit for how much of it worked. It keeps a code for each
 * division and pad complex, merged here by name, and state codes of its own, made ISO here. A launch
 * whose time is unknown is at the start of its day. It counts a Starship test flight as 120 t of
 * payload, the ship itself, so those have none here.
 */
export const spaceLaunches = async () => {
  const [launchText, siteText, organizationText] = await Promise.all([
    fetchText(`${CATALOG}/launch/launch.tsv`),
    fetchText(`${CATALOG}/tables/sites.tsv`),
    fetchText(`${CATALOG}/tables/orgs.tsv`),
  ]);

  const siteRows = new Map(tableOf(siteText).map((row) => [row.get("Site") ?? "", row] as const));

  const organizationRows = new Map(
    tableOf(organizationText).map((row) => [row.get("Code") ?? "", row] as const),
  );

  const everyOrbital = tableOf(launchText).filter((row) =>
    (row.get("LaunchCode") ?? "").startsWith("O"),
  );

  const last = everyOrbital.map(dayOf).toSorted().at(-1) ?? "";
  const from = monthStart(last, 35);
  const orbital = everyOrbital.filter((row) => dayOf(row) >= from);

  const operatorIds = namedOnce(orbital.map(agencyOf), organizationRows, operatorNameOf);
  const siteIds = namedOnce(orbital.map(siteOf), siteRows, nameOf);

  const launches = orbital.map((row) => {
    const category = (row.get("Category") ?? "").split(" ")[1] ?? "";

    return {
      id: row.get("Launch_Tag") ?? "",
      launched_at: instantOf(row.get("Launch_Date") ?? ""),
      mission: row.get("Flight") ?? row.get("Mission") ?? row.get("Launch_Tag") ?? "",
      operator: operatorIds.get(agencyOf(row)) ?? null,
      orbit: ORBITS.get(category) ?? null,
      outcome: outcomeOf(row.get("LaunchCode") ?? ""),
      payload_t: isStarship(row) ? null : Number(row.get("OrbPay") ?? "0") || null,
      rocket: row.get("LV_Type") ?? null,
      site: siteIds.get(siteOf(row)) ?? null,
    };
  });

  return {
    operators: used(launches.map((launch) => launch.operator)).map((id) => {
      const row = organizationRows.get(id);

      return {
        country: countryOf(row?.get("StateCode")),
        full_name: row?.get("EName") ?? row?.get("Name") ?? id,
        id,
        name: operatorNameOf(row) ?? id,
      };
    }),
    sites: used(launches.map((launch) => launch.site)).map((id) => {
      const row = siteRows.get(id);

      return {
        country: countryOf(row?.get("StateCode")),
        id,
        latitude: Number(row?.get("Latitude")),
        launches: launches.filter((launch) => launch.site === id).length,
        longitude: Number(row?.get("Longitude")),
        name: nameOf(row) ?? id,
      };
    }),
    launches,
  } satisfies DemoTables;
};
