import { z } from "zod";

import type { DemoTables } from "../source.ts";
import { daysBefore, fetchJson, mended, shortened, titled, today } from "../source.ts";

const REQUESTS_URL = "https://data.cityofnewyork.us/resource/erm2-nwe9.json";

const DAYS = 60;

const SAMPLE = "%37";

const CATEGORIES = [
  "Curb Condition",
  "Damaged Tree",
  "Dead/Dying Tree",
  "Graffiti",
  "Illegal Dumping",
  "Litter Basket Complaint",
  "Litter Basket Request",
  "Maintenance or Facility",
  "Overgrown Tree/Branches",
  "Root/Sewer/Sidewalk Condition",
  "Sidewalk Condition",
  "Street Condition",
  "Street Light Condition",
  "Street Sign - Damaged",
  "Street Sign - Missing",
  "Traffic Signal Condition",
];

const STATUSES = new Map([
  ["Assigned", "assigned"],
  ["Closed", "closed"],
  ["In Progress", "in_progress"],
  ["Open", "open"],
  ["Pending", "pending"],
]);

const CHANNELS = new Map([
  ["MOBILE", "mobile"],
  ["ONLINE", "online"],
  ["PHONE", "phone"],
]);

const requestSchema = z.object({
  agency: z.string(),
  agency_name: z.string(),
  borough: z.string().optional(),
  closed_date: z.string().optional(),
  complaint_type: z.string(),
  created_date: z.string(),
  cross_street_1: z.string().optional(),
  cross_street_2: z.string().optional(),
  descriptor: z.string().optional(),
  intersection_street_1: z.string().optional(),
  intersection_street_2: z.string().optional(),
  latitude: z.string().optional(),
  longitude: z.string().optional(),
  open_data_channel_type: z.string().optional(),
  resolution_description: z.string().optional(),
  status: z.string(),
  street_name: z.string().optional(),
  unique_key: z.string(),
});

const instantOf = (local: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime("America/New_York").toInstant().toString();

const streetOf = (street: string | undefined) => (street === undefined ? null : titled(street));

const nearby = (degrees: string) => Math.round(Number(degrees) * 1000) / 1000;

/**
 * NYC Open Data's 311 Service Requests of the last 60 days, one in a hundred by the last digits of
 * its number: https://data.cityofnewyork.us/d/erm2-nwe9. Only reports about public places, nothing
 * about someone's home, each placed to about a block so a point never names a building.
 */
export const cityRequests = async () => {
  const query = new URLSearchParams({
    $limit: "5000",
    $order: "created_date",
    $where: [
      `created_date >= '${daysBefore(today(), DAYS)}'`,
      `complaint_type in (${CATEGORIES.map((category) => `'${category}'`).join(", ")})`,
      `unique_key like '${SAMPLE}'`,
    ].join(" and "),
  });

  const found = await fetchJson(`${REQUESTS_URL}?${query.toString()}`, z.array(requestSchema));

  const requests = found.flatMap((row) => {
    const status = STATUSES.get(row.status);

    if (
      status === undefined ||
      row.latitude === undefined ||
      row.longitude === undefined ||
      row.descriptor === undefined ||
      row.borough === undefined ||
      row.borough === "Unspecified"
    ) {
      return [];
    }

    return [
      {
        agency: row.agency,
        borough: titled(row.borough),
        category: row.complaint_type,
        channel: CHANNELS.get(row.open_data_channel_type ?? "") ?? null,
        closed_at:
          status === "closed" && row.closed_date !== undefined ? instantOf(row.closed_date) : null,
        cross_street_1: streetOf(row.cross_street_1 ?? row.intersection_street_1),
        cross_street_2: streetOf(row.cross_street_2 ?? row.intersection_street_2),
        id: Number(row.unique_key),
        latitude: nearby(row.latitude),
        longitude: nearby(row.longitude),
        opened_at: instantOf(row.created_date),
        problem: row.descriptor,
        resolution:
          row.resolution_description === undefined
            ? null
            : shortened(mended(row.resolution_description), 280),
        status,
        street: streetOf(row.street_name ?? row.intersection_street_1),
      },
    ];
  });

  const agencies = new Map(
    found.map((row) => [row.agency, { id: row.agency, name: row.agency_name }]),
  );

  return {
    agencies: [...agencies.values()].toSorted((a, b) => a.id.localeCompare(b.id)),
    requests,
  } satisfies DemoTables;
};
