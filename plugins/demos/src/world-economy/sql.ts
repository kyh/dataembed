import { insertRows } from "../rows.ts";
import data from "./data.json" with { type: "json" };

export const SQL = `
CREATE TABLE countries (
  id text PRIMARY KEY,
  name text NOT NULL,
  region text CHECK (region IN ('East Asia & Pacific', 'Europe & Central Asia', 'Latin America & Caribbean', 'Middle East, North Africa, Afghanistan & Pakistan', 'North America', 'South Asia', 'Sub-Saharan Africa')),
  income_group text CHECK (income_group IN ('High income', 'Upper middle income', 'Lower middle income', 'Low income')),
  capital text,
  population bigint,
  gdp_billions numeric(9, 1),
  gdp_per_person int,
  gdp_growth numeric(6, 2),
  inflation numeric(8, 2),
  unemployment numeric(5, 2),
  life_expectancy numeric(4, 1),
  latitude numeric(8, 4),
  longitude numeric(8, 4)
);

CREATE TABLE country_years (
  id text PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  country text NOT NULL REFERENCES countries (id) ON DELETE CASCADE,
  year date NOT NULL,
  population bigint,
  gdp_billions numeric(9, 1),
  gdp_per_person int,
  gdp_growth numeric(6, 2),
  inflation numeric(8, 2),
  unemployment numeric(5, 2),
  life_expectancy numeric(4, 1)
);

${insertRows(data)}
`;
