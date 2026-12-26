import countries from "i18n-iso-countries";

/** The maps a geo chart draws: the world's countries, or the US states. */
export type GeoScope = "us" | "world";

const STATE_FIPS = new Map([
  ["AK", "02"],
  ["AL", "01"],
  ["AR", "05"],
  ["AZ", "04"],
  ["CA", "06"],
  ["CO", "08"],
  ["CT", "09"],
  ["DC", "11"],
  ["DE", "10"],
  ["FL", "12"],
  ["GA", "13"],
  ["HI", "15"],
  ["IA", "19"],
  ["ID", "16"],
  ["IL", "17"],
  ["IN", "18"],
  ["KS", "20"],
  ["KY", "21"],
  ["LA", "22"],
  ["MA", "25"],
  ["MD", "24"],
  ["ME", "23"],
  ["MI", "26"],
  ["MN", "27"],
  ["MO", "29"],
  ["MS", "28"],
  ["MT", "30"],
  ["NC", "37"],
  ["ND", "38"],
  ["NE", "31"],
  ["NH", "33"],
  ["NJ", "34"],
  ["NM", "35"],
  ["NV", "32"],
  ["NY", "36"],
  ["OH", "39"],
  ["OK", "40"],
  ["OR", "41"],
  ["PA", "42"],
  ["PR", "72"],
  ["RI", "44"],
  ["SC", "45"],
  ["SD", "46"],
  ["TN", "47"],
  ["TX", "48"],
  ["UT", "49"],
  ["VA", "51"],
  ["VT", "50"],
  ["WA", "53"],
  ["WI", "55"],
  ["WV", "54"],
  ["WY", "56"],
]);

const normalized = (name: string) => name.trim().toLowerCase();

/**
 * The map feature a row's place names: the atlas id of a country (by ISO code, either length,
 * or by the atlas's name for it) or a state (by its postal code or name). Null when none matches.
 */
export const regionIdOf = (
  region: string,
  scope: GeoScope,
  idByName: ReadonlyMap<string, string>,
) => {
  const code = region.trim().toUpperCase();

  if (scope === "us") {
    return STATE_FIPS.get(code) ?? idByName.get(normalized(region)) ?? null;
  }

  const numeric = code.length === 2 ? countries.alpha2ToNumeric(code) : undefined;

  return (
    numeric ??
    (code.length === 3 ? countries.alpha3ToNumeric(code) : undefined) ??
    idByName.get(normalized(region)) ??
    null
  );
};

const COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/** What a feature `regionIdOf` found is called: a country or a state by name, never its code. */
export const regionNameOf = (
  id: string,
  scope: GeoScope,
  nameById: ReadonlyMap<string, string>,
) => {
  const alpha2 = scope === "world" ? countries.numericToAlpha2(id) : undefined;

  return (alpha2 === undefined ? undefined : COUNTRY_NAMES.of(alpha2)) ?? nameById.get(id) ?? null;
};

/** The lookup `regionIdOf` reads names with: each feature's lowercased name to its id. */
export const idByNameOf = (features: readonly { id: string; name: string }[]) =>
  new Map(features.map((feature) => [normalized(feature.name), feature.id]));
