import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { DemoServerBinding } from "@repo/plugin-sdk/contributions/demos";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { SQL as CITY_REQUESTS } from "./city-requests/sql.ts";
import cityRequestsTemplate from "./city-requests/template.json" with { type: "json" };
import { SQL as FOOD_RECALLS } from "./food-recalls/sql.ts";
import foodRecallsTemplate from "./food-recalls/template.json" with { type: "json" };
import { manifest } from "./manifest.ts";
import { SQL as POWER_PROJECTS } from "./power-projects/sql.ts";
import powerProjectsTemplate from "./power-projects/template.json" with { type: "json" };
import { filled, SNAPSHOT_WORDS } from "./snapshot-words.ts";
import { SQL as SPACE_LAUNCHES } from "./space-launches/sql.ts";
import spaceLaunchesTemplate from "./space-launches/template.json" with { type: "json" };
import { SQL as STARTUP_AWARDS } from "./startup-awards/sql.ts";
import startupAwardsTemplate from "./startup-awards/template.json" with { type: "json" };
import { SQL as WORLD_ECONOMY } from "./world-economy/sql.ts";
import worldEconomyTemplate from "./world-economy/template.json" with { type: "json" };

const demoTemplateSchema = z.strictObject({
  bindings: z.record(z.string(), z.string()),
  document: jsonObjectSchema,
});

const templateOf = (
  id: keyof typeof SNAPSHOT_WORDS,
  template: z.infer<typeof demoTemplateSchema>,
) => demoTemplateSchema.parse(JSON.parse(filled(JSON.stringify(template), SNAPSHOT_WORDS[id])));

export default definePluginServer(manifest, {
  demos: {
    "city-requests": {
      sql: CITY_REQUESTS,
      template: templateOf("city-requests", demoTemplateSchema.parse(cityRequestsTemplate)),
    },
    "food-recalls": {
      sql: FOOD_RECALLS,
      template: templateOf("food-recalls", demoTemplateSchema.parse(foodRecallsTemplate)),
    },
    "power-projects": {
      sql: POWER_PROJECTS,
      template: templateOf("power-projects", demoTemplateSchema.parse(powerProjectsTemplate)),
    },
    "space-launches": {
      sql: SPACE_LAUNCHES,
      template: templateOf("space-launches", demoTemplateSchema.parse(spaceLaunchesTemplate)),
    },
    "startup-awards": {
      sql: STARTUP_AWARDS,
      template: templateOf("startup-awards", demoTemplateSchema.parse(startupAwardsTemplate)),
    },
    "world-economy": {
      sql: WORLD_ECONOMY,
      template: templateOf("world-economy", demoTemplateSchema.parse(worldEconomyTemplate)),
    },
  } satisfies Record<string, DemoServerBinding>,
});
