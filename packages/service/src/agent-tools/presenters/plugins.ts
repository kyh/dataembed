/**
 * The plugins tools' presenters: an action's outcome, its data cut to a list's length, or the job
 * it started (`./jobs`).
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { runActionInput } from "@repo/contract/plugin/plugin-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import { compactValue, LIST_TEXT_LIMIT } from "../compact";
import { presentJob } from "./jobs";
import type { Presenters } from "./presenter";
import { presenter } from "./presenter";

export const pluginPresenters = {
  "plugins.runAction": presenter(runActionInput, async (input, { context }) => {
    const outcome = await call(appRouter.plugins.runAction, input, { context });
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
