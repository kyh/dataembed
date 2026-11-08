/**
 * Find records: an action that starts an import job (`ctx.agent.startJob`), our agent searching
 * the web for what the person described and adding each match as a new record, up to the
 * request's limit, itself capped by the Max results setting.
 */
import { definePluginServer } from "@repo/plugin-sdk/server";

import { findRecordsActionInput } from "./find-records/input";
import { importTask } from "./find-records/task";
import { manifest } from "./manifest";

export default definePluginServer(manifest, (api) => {
  api.actions.register({
    description:
      "Finds records on the web from a description in plain words, and adds each match as a new record with the fields its page states, skipping ones already there. It runs as a job.",
    execute: async ({ ctx, input, target }) => {
      const { object } = target;
      if (!object) {
        throw new Error("Choose the object to add records to.");
      }
      const { maxResults } = ctx.settings;
      const limit = Math.min(input.limit ?? maxResults, maxResults);
      const job = await ctx.agent.startJob({
        kind: "import",
        objectId: object.id,
        task: importTask({ limit, object, query: input.query }),
        title: `Find ${object.labelPlural.toLowerCase()}: ${input.query}`,
        total: limit,
      });
      return {
        job,
        kind: "job",
        message: `Looking for up to ${limit} ${(limit === 1 ? object.labelSingular : object.labelPlural).toLowerCase()} on the web.`,
      };
    },
    icon: "globe",
    id: "find-records",
    input: findRecordsActionInput,
    requires: ["insert"],
    target: "object",
    title: "Find records",
  });
});
