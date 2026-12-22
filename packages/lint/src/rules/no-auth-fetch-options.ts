import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const rootName = (callee: ESTree.Expression | ESTree.Super) => {
  let node = callee;

  while (node.type === "MemberExpression") {
    node = node.object;
  }

  return node.type === "Identifier" ? node.name : null;
};

const hasFetchOptions = (argument: ESTree.Argument) =>
  argument.type === "ObjectExpression" &&
  argument.properties.some(
    (property) =>
      property.type === "Property" &&
      property.key.type === "Identifier" &&
      property.key.name === "fetchOptions",
  );

/** `authClient` throws by itself, so a call that sets its own options is a second way to call it. */
export const noAuthFetchOptions = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        if (rootName(node.callee) === "authClient" && node.arguments.some(hasFetchOptions)) {
          context.report({ messageId: "perCall", node });
        }
      },
    };
  },
  meta: {
    docs: { description: "Call authClient one way: it throws by itself, inside a mutation." },
    messages: {
      perCall:
        "authClient already throws on every failure (apps/web/src/auth/auth-client.ts). Drop fetchOptions, call it in a mutation, and read the refusal with authRefusalOf.",
    },
    type: "problem",
  },
});
