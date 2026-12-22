import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const isBareTable = (callee: ESTree.Expression) =>
  (callee.type === "Identifier" && callee.name === "pgTable") ||
  (callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "snakeCase" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "table");

/** Every table of our database turns on Row Level Security. */
export const rlsTables = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (isBareTable(node.callee)) {
          context.report({ messageId: "bare", node });
        }
      },
    };
  },
  meta: {
    docs: { description: "Every table turns on Row Level Security." },
    messages: {
      bare: "Declare the table with snakeCase.table.withRLS(...): a bare table leaves Row Level Security off, so Supabase's public API can read it.",
    },
    type: "problem",
  },
});
