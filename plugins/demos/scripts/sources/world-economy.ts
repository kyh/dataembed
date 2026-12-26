import { z } from "zod";

import type { DemoTables } from "../source.ts";
import { fetchJson } from "../source.ts";

const API = "https://api.worldbank.org/v2";

const INDICATORS = {
  gdp_billions: "NY.GDP.MKTP.CD",
  gdp_growth: "NY.GDP.MKTP.KD.ZG",
  gdp_per_person: "NY.GDP.PCAP.CD",
  inflation: "FP.CPI.TOTL.ZG",
  life_expectancy: "SP.DYN.LE00.IN",
  population: "SP.POP.TOTL",
  unemployment: "SL.UEM.TOTL.ZS",
};

type Measure = keyof typeof INDICATORS;

const MEASURES = [
  "gdp_billions",
  "gdp_growth",
  "gdp_per_person",
  "inflation",
  "life_expectancy",
  "population",
  "unemployment",
] as const satisfies readonly Measure[];

const ROUNDING = {
  gdp_billions: 1,
  gdp_growth: 2,
  gdp_per_person: 0,
  inflation: 2,
  life_expectancy: 1,
  population: 0,
  unemployment: 2,
} satisfies Record<Measure, number>;

const G20 = "ARG;AUS;BRA;CAN;CHN;DEU;FRA;GBR;IDN;IND;ITA;JPN;KOR;MEX;RUS;SAU;TUR;USA;ZAF";

const named = z.object({ value: z.string() });

const countriesSchema = z.tuple([
  z.unknown(),
  z.array(
    z.object({
      capitalCity: z.string(),
      id: z.string(),
      incomeLevel: named,
      latitude: z.string(),
      longitude: z.string(),
      name: z.string(),
      region: named,
    }),
  ),
]);

const valuesSchema = z.tuple([
  z.unknown(),
  z.array(
    z.object({ countryiso3code: z.string(), date: z.string(), value: z.number().nullable() }),
  ),
]);

const valuesOf = async (measure: Measure, countries: string, range: string) => {
  const [, values] = await fetchJson(
    `${API}/country/${countries}/indicator/${INDICATORS[measure]}?format=json&per_page=20000&${range}`,
    valuesSchema,
  );

  const scale = 10 ** ROUNDING[measure];
  const unit = measure === "gdp_billions" ? 1e9 : 1;

  return new Map(
    values.flatMap(({ countryiso3code, date, value }) =>
      value === null
        ? []
        : [[`${countryiso3code}-${date}`, Math.round((value / unit) * scale) / scale] as const],
    ),
  );
};

const measured = async (countries: string, range: string) => {
  const read = await Promise.all(
    MEASURES.map(async (measure) => [measure, await valuesOf(measure, countries, range)] as const),
  );

  return (key: `${string}-${string}`) =>
    Object.fromEntries(read.map(([measure, values]) => [measure, values.get(key) ?? null]));
};

/**
 * The World Bank's World Development Indicators: for every economy, the latest year that most have
 * figures for, or the year before where it has none, and every year
 * since 1960 for the G20's member countries:
 * https://databank.worldbank.org/source/world-development-indicators
 */
export const worldEconomy = async () => {
  const [, listed] = await fetchJson(`${API}/country?format=json&per_page=400`, countriesSchema);

  const economies = listed.filter((country) => country.region.value !== "Aggregates");
  const thisYear = new Date().getUTCFullYear();

  const [latest, yearly] = await Promise.all([
    measured("all", `date=${String(thisYear - 4)}:${String(thisYear)}`),
    measured(G20, `date=1960:${String(thisYear)}`),
  ]);

  const latestYear = [thisYear, thisYear - 1, thisYear - 2, thisYear - 3].find(
    (year) =>
      economies.filter(({ id }) => latest(`${id}-${String(year)}`).gdp_billions !== null).length >
      economies.length / 2,
  );

  if (latestYear === undefined) {
    throw new Error("No recent year has figures for most economies");
  }

  const countries = economies.map((country) => {
    const now = latest(`${country.id}-${String(latestYear)}`);
    const before = latest(`${country.id}-${String(latestYear - 1)}`);

    return {
      capital: country.capitalCity === "" ? null : country.capitalCity,
      id: country.id,
      income_group: country.incomeLevel.value,
      latitude: country.latitude === "" ? null : Number(country.latitude),
      longitude: country.longitude === "" ? null : Number(country.longitude),
      name: country.name,
      region: country.region.value.trim(),
      ...Object.fromEntries(
        MEASURES.map((measure) => [measure, now[measure] ?? before[measure] ?? null]),
      ),
    };
  });

  const names = new Map(countries.map((country) => [country.id, country.name]));
  const years = Array.from({ length: latestYear - 1959 }, (_, at) => 1960 + at);

  return {
    countries,
    country_years: G20.split(";").flatMap((id) =>
      years.map((year) => ({
        country: id,
        id: `${id}-${String(year)}`,
        name: `${names.get(id) ?? id}, ${String(year)}`,
        year: `${String(year)}-01-01`,
        ...yearly(`${id}-${String(year)}`),
      })),
    ),
  } satisfies DemoTables;
};
