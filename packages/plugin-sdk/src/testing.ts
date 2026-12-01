import { createORPCClient } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { ContractClient } from "@repo/contract";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { noop } from "@tanstack/react-query";
import { createElement, Fragment } from "react";
import { z } from "zod";

import type { HostComponents, PluginHost } from "./app.ts";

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
    createElement(Fragment, null, read.kind === "loading" ? loading : read.failure.message),
  RecordLink: ({ children }) => createElement(Fragment, null, children),
  TimeAgo: ({ value }) => createElement(Fragment, null, value),
};

const noClient: ContractClient = createORPCClient({
  call: async () => await Promise.reject(new Error("fakeHost: pass orpc to read or write")),
});

const noOrpc = createTanstackQueryUtils(noClient);

/** Components render children or plain text, `orpc` rejects every call, actions are no-ops. */
export const fakeHost = (overrides: Partial<PluginHost> = {}) =>
  ({
    applyAgentCalls: async () => {
      await Promise.resolve();
    },
    askCopilot: noop,
    components: FAKE_COMPONENTS,
    fields: {
      format: (_field, value) => plainText(value),
      type: () => null,
    },
    navigate: noop,
    offerUndo: noop,
    orpc: noOrpc,
    showError: noop,
    slug: "workspace",
    ...overrides,
  }) satisfies PluginHost;
