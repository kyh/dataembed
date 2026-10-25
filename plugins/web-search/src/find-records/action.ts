import { z } from "zod";

import type { ActionDefinition } from "@repo/plugin-sdk/server";

import { NO_PROVIDER_MESSAGE, resolveProviders } from "../search/providers/resolve-providers";
import { parseSettings } from "../settings";
import { FIND_RECORDS_JOB_ID } from "./job";
import type { FindRecordsJobInput } from "./job";

const TITLE_QUERY_CHARS = 60;

export const findRecordsActionInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Most records to create (defaults to, and is capped by, the Max results setting)"),
  query: z
    .string()
    .trim()
    .min(3)
    .max(2000)
    .describe("What to find, in plain words, e.g. 'Series A fintech startups in Berlin'"),
});

const shorten = (text: string): string =>
  text.length > TITLE_QUERY_CHARS ? `${text.slice(0, TITLE_QUERY_CHARS - 1)}…` : text;

export const findRecordsAction: ActionDefinition<typeof findRecordsActionInput> = {
  description:
    "Searches the web for what the query describes and creates one record per matching page, filling the fields the page states. Pages already stored on a record are skipped. Runs in the background.",
  execute: async ({ ctx, input, target }) => {
    const { object } = target;
    if (!object) {
      return { kind: "result", message: "Choose an object to add the records to." };
    }
    // `requires` keeps the action off objects that don't accept records; this covers a
    // capability that changed between listing and running.
    if (!object.canInsert) {
      return {
        kind: "result",
        message: `${object.labelPlural} doesn't accept new records, so nothing can be added to it.`,
      };
    }
    const providers = await resolveProviders(ctx);
    if (providers.length === 0) {
      return { kind: "result", message: NO_PROVIDER_MESSAGE };
    }

    const { maxResults } = parseSettings(ctx.settings);
    const jobInput: FindRecordsJobInput = {
      limit: Math.min(input.limit ?? maxResults, maxResults),
      object: object.id,
      query: input.query,
    };
    const run = await ctx.runs.start({
      input: jobInput,
      jobId: FIND_RECORDS_JOB_ID,
      objectId: object.id,
      title: `Find ${object.labelPlural.toLowerCase()}: ${shorten(input.query)}`,
    });
    return { kind: "run", run };
  },
  icon: "globe",
  id: "find-records",
  input: findRecordsActionInput,
  requires: ["insert"],
  target: "object",
  title: "Find records from the web",
};
