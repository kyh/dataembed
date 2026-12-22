import { defineRule } from "@oxlint/plugins";

/** A Server Action is a write no agent, script or outside client can reach. */
export const noServerActions = defineRule({
  create(context) {
    return {
      ExpressionStatement(node) {
        if (node.directive === "use server") {
          context.report({ messageId: "serverAction", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description: "Mutations go through oRPC or the better-auth client, never Server Actions.",
    },
    messages: {
      serverAction:
        "No Server Actions: agents and scripts can't call one. Add an oRPC procedure (@repo/contract + @repo/service) or call the better-auth client.",
    },
    type: "problem",
  },
});
