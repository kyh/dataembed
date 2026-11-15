import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

/** React's, and Base UI's layout effect that runs on the server too. */
const EFFECT_HOOKS = new Set([
  "useEffect",
  "useInsertionEffect",
  "useIsoLayoutEffect",
  "useLayoutEffect",
]);

const TEST_FILE = /\.(?:test|type-test)\.[cm]?[jt]sx?$/u;

const calleeName = (callee: ESTree.Expression): string | null => {
  if (callee.type === "Identifier") {
    return callee.name;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return null;
};

/**
 * An effect is how state gets synced into more state: the flag that mirrors a prop, the ref that
 * remembers what a query said last time. Each of those is a state machine nobody drew. So every
 * effect is reported, and one that stays names what outside React it keeps in step.
 */
export const noUnexplainedEffect = defineRule({
  create(context) {
    if (TEST_FILE.test(context.filename)) {
      return {};
    }
    return {
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name !== null && EFFECT_HOOKS.has(name)) {
          context.report({ messageId: "effect", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Report every React effect; one that stays says what outside React it keeps in step.",
    },
    messages: {
      effect:
        "Reconsider this effect before keeping it. " +
        "A value computable from props, state or a query is computed during render. " +
        "A response to a person's action runs in that handler, or in the mutation's own callbacks. " +
        "State that resets when a prop changes is a `key` on the component. " +
        "Server state is a query (`refetchInterval`, `select`, the mutation cache's `invalidates`), never a copy of one. " +
        "A value read from outside React is `useSyncExternalStore`. " +
        "Steps that follow one another are one reducer over a discriminated union, not flags an effect keeps in line. " +
        "An effect is right only while it keeps something outside React in step with this component: " +
        "a DOM node, a listener, a timer, a connection, a store's subscription, focus. " +
        "If this one does, say what on the line above: " +
        "`// oxlint-disable-next-line dataembed/no-unexplained-effect -- <what it keeps in step, and why>`.",
    },
    type: "suggestion",
  },
});
