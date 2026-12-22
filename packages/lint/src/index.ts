import { definePlugin } from "@oxlint/plugins";

import { noAuthFetchOptions } from "./rules/no-auth-fetch-options.ts";
import { noServerActions } from "./rules/no-server-actions.ts";
import { noUnexplainedEffect } from "./rules/no-unexplained-effect.ts";
import { requireSuppressionReason } from "./rules/require-suppression-reason.ts";
import { rlsTables } from "./rules/rls-tables.ts";

export default definePlugin({
  meta: { name: "dataembed" },
  rules: {
    "no-auth-fetch-options": noAuthFetchOptions,
    "no-server-actions": noServerActions,
    "no-unexplained-effect": noUnexplainedEffect,
    "require-suppression-reason": requireSuppressionReason,
    "rls-tables": rlsTables,
  },
});
