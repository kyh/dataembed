import { definePlugin } from "@oxlint/plugins";

import { noUnexplainedEffect } from "./rules/no-unexplained-effect.ts";
import { requireSuppressionReason } from "./rules/require-suppression-reason.ts";

export default definePlugin({
  meta: { name: "dataembed" },
  rules: {
    "no-unexplained-effect": noUnexplainedEffect,
    "require-suppression-reason": requireSuppressionReason,
  },
});
