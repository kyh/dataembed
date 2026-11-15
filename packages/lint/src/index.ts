// The repo's own lint rules, loaded by `oxlint.config.ts` as a JS plugin. A convention a rule can
// hold is held here, where an editor and an agent's edit hook report it at once, rather than in
// prose or in a test that reads source files.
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
