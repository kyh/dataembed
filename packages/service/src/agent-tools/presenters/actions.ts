import { call } from "@orpc/server";
import { runActionInput } from "@repo/contract/action/action-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router";
import { compactValue, LIST_TEXT_LIMIT } from "../compact";
import { presentJob } from "./jobs";
import type { Presenters } from "./presenter";
import { presenter } from "./presenter";

export const actionPresenters = {
  "actions.run": presenter(runActionInput, async (input, { context }) => {
    const outcome = await call(appRouter.actions.run, input, { context });

    if (outcome.kind === "job") {
      return { ...presentJob(outcome.job), message: outcome.message };
    }

    const presented: JsonObject = {
      data: compactValue(outcome.data, LIST_TEXT_LIMIT),
      message: outcome.message,
    };

    return presented;
  }),
} satisfies Presenters;
