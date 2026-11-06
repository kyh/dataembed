import { truncate } from "@repo/contract/text";
import type { ActionDefinition } from "@repo/plugin-sdk/server";

import type { WebSearchSettings } from "../manifest";
import { findRecordsActionInput } from "./input";
import { FIND_RECORDS_JOB_ID } from "./job";
import type { FindRecordsJobInput } from "./job";

const TITLE_QUERY_CHARS = 60;

export const findRecordsAction: ActionDefinition<typeof findRecordsActionInput, WebSearchSettings> =
  {
    description:
      "Searches the web for what the query describes and creates one record per matching page, filling the fields the page states. Pages already stored on a record are skipped. Runs in the background.",
    execute: async ({ ctx, input, target }) => {
      // The runtime resolved the object (an `object` target) and checked `requires` and the
      // plugin's readiness (a search provider) before calling this.
      const { object } = target;
      if (!object) {
        throw new Error("Find records runs on an object.");
      }
      const { maxResults } = ctx.settings;
      const jobInput: FindRecordsJobInput = {
        limit: Math.min(input.limit ?? maxResults, maxResults),
        object: object.id,
        query: input.query,
      };
      const run = await ctx.runs.start({
        input: jobInput,
        jobId: FIND_RECORDS_JOB_ID,
        objectId: object.id,
        title: `Find ${object.labelPlural.toLowerCase()}: ${truncate(input.query, TITLE_QUERY_CHARS)}`,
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
