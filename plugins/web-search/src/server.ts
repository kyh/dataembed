import { definePluginServer } from "@repo/plugin-sdk/server";

import { findRecordsActionInput } from "./find-records/input.ts";
import { findRecordsMessage } from "./find-records/message.ts";
import { manifest } from "./manifest.ts";

export default definePluginServer(manifest, {
  actions: {
    "find-records": {
      description:
        "Finds records on the web from a description in plain words, and adds each match as a new record with the fields its page states, skipping ones already there. It runs as a job.",
      execute: async ({ ctx, input, target: { object } }) => {
        const { maxResults } = ctx.settings;
        const limit = Math.min(input.limit ?? maxResults, maxResults);

        const job = await ctx.agent.startJob({
          kind: "find_records",
          objectId: object.id,
          message: findRecordsMessage({ limit, object, query: input.query }),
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
      input: findRecordsActionInput,
      requires: ["create"],
      target: "object",
      title: "Find records",
    },
  },
});
