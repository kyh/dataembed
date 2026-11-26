import type { JsonValue } from "@repo/contract/value/value-schema";
import { createElement, Fragment } from "react";
import { z } from "zod";

import type { HostComponents, PluginHost } from "./app";

export { makeField } from "@repo/contract/field/field.fixture";

export { makeObject } from "@repo/contract/object/object.fixture";

const plainText = (value: JsonValue | undefined) => {
  const text = z.string().safeParse(value);

  return text.success ? text.data : JSON.stringify(value ?? null);
};

const FAKE_COMPONENTS: HostComponents = {
  ActivityUndo: ({ entry }) => createElement(Fragment, null, entry.undo.state),
  FieldInput: ({ value }) => createElement(Fragment, null, plainText(value)),
  FieldValue: ({ value }) => createElement(Fragment, null, plainText(value)),
  Link: ({ children }) => createElement(Fragment, null, children),
  NavLink: ({ children }) => createElement(Fragment, null, children),
  ReadFallback: ({ loading, read }) =>
    read.kind === "loading"
      ? (loading ?? null)
      : createElement(Fragment, null, read.failure.message),
  RecordLink: ({ children }) => createElement(Fragment, null, children),
  TimeAgo: ({ value }) => createElement(Fragment, null, value),
};

const noOrpc = new Proxy(
  {},
  {
    get: () => {
      throw new Error("fakeHost: pass orpc to read or write");
    },
  },
);

/** Components render children or plain text, `orpc` throws on use, actions are no-ops. */
export const fakeHost = (overrides: Partial<PluginHost> = {}) =>
  ({
    applyAgentCalls: () => Promise.resolve(),
    askCopilot: () => null,
    components: FAKE_COMPONENTS,
    fields: {
      format: (_field, value) => plainText(value),
      type: () => null,
    },
    navigate: () => null,
    offerUndo: () => null,
    // oxlint-disable-next-line typescript/consistent-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- every member access of the proxy throws, so no member's type is ever relied on
    orpc: noOrpc as PluginHost["orpc"],
    showError: () => null,
    slug: "workspace",
    ...overrides,
  }) satisfies PluginHost;
