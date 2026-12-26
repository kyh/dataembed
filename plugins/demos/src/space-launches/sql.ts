import { insertRows } from "../rows.ts";
import data from "./data.json" with { type: "json" };

export const SQL = `
CREATE TABLE operators (
  id text PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  full_name text,
  country text
);

CREATE TABLE sites (
  id text PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  country text,
  launches int,
  latitude numeric(8, 4),
  longitude numeric(8, 4)
);

CREATE TABLE launches (
  id text PRIMARY KEY DEFAULT gen_random_uuid(),
  mission text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'partial', 'failure')),
  launched_at timestamptz NOT NULL,
  rocket text,
  operator text REFERENCES operators (id) ON DELETE SET NULL,
  site text REFERENCES sites (id) ON DELETE SET NULL,
  orbit text CHECK (orbit IN ('low', 'sun_synchronous', 'space_station', 'medium', 'geostationary', 'high')),
  payload_t numeric(8, 3)
);

${insertRows(data)}
`;
