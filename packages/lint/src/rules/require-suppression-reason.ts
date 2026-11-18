import { defineRule } from "@oxlint/plugins";

/**
 * A lint suppression is a claim that the rule is wrong here, so it says why, after ` -- `. (A
 * type-check suppression already must: `typescript/ban-ts-comment`.)
 */
export const requireSuppressionReason = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      Program() {
        for (const directive of sourceCode.getDisableDirectives().directives) {
          if (directive.type !== "enable" && directive.justification.trim() === "") {
            context.report({ loc: directive.node.loc, messageId: "reason" });
          }
        }
      },
    };
  },
  meta: {
    docs: { description: "Require every lint suppression to say why." },
    messages: {
      reason: "Say why this rule is wrong here: end the directive with ` -- <reason>`.",
    },
    type: "problem",
  },
});
