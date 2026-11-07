import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { TestContext } from "node:test";
import type { ComponentProps, ReactNode } from "react";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  environmentManager,
} from "@tanstack/react-query";
import type { QueryObserverOptions } from "@tanstack/react-query";
import { ClientError, EveAgentStore, conversationReducer } from "eve/client";
import { z } from "zod";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";

import { CopilotWelcome } from "./copilot-welcome";
import { ConversationStatus } from "./thread-conversation";
import { OUTAGE_RECHECK_MS, copilotStateQuery, useCopilotOutage } from "./use-copilot-outage";
import type { CopilotOutage } from "./use-copilot-outage";

// tsx reads this package's tsconfig only for its own files, so @repo/ui's JSX compiles classic.
Object.assign(globalThis, { React });

const ignore = () => null;

type CopilotState = Pick<PluginInfo, "state" | "stateMessage">;

type StateOptions = Pick<QueryObserverOptions, "refetchInterval" | "staleTime"> & {
  input: { pluginId: string };
};

/** The host's API, with the copilot's state read from `readPlugin`. */
const orpcReading = (readPlugin: () => { plugin: CopilotState } | null) =>
  new Proxy(fakeHost().orpc, {
    get: (_utils, namespace) => {
      if (namespace === "plugins") {
        return {
          get: {
            queryOptions: ({ input, ...options }: StateOptions) => ({
              ...options,
              queryFn: readPlugin,
              queryKey: ["plugin", input.pluginId],
            }),
          },
        };
      }
      return namespace === "workspace"
        ? { get: { queryOptions: () => ({ queryFn: ignore, queryKey: ["workspace"] }) } }
        : undefined;
    },
  });

const orpc = orpcReading(ignore);

const textOf = (node: ReactNode, copilot?: CopilotState) => {
  const queryClient = new QueryClient();
  if (copilot) {
    queryClient.setQueryData(["plugin", "copilot"], { plugin: copilot });
  }
  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={fakeHost({ orpc })}>{node}</PluginHostContext>
    </QueryClientProvider>,
  );
  return html.replaceAll(/<[^>]*>/gu, "").replaceAll("&#x27;", "'");
};

const reachable: CopilotOutage = { message: null, recheck: ignore };
const down: CopilotOutage = { message: COPILOT_UNREACHABLE_MESSAGE, recheck: ignore };

const { snapshot } = new EveAgentStore({ host: "", reducer: conversationReducer });

type Agent = ComponentProps<typeof ConversationStatus>["agent"];

const statusOf = (
  agent: Partial<Agent>,
  outage: CopilotOutage,
  onResend: (() => void) | null = null,
) =>
  textOf(
    <ConversationStatus
      agent={{ ...snapshot, resume: () => Promise.resolve(), ...agent }}
      onResend={onResend}
      onStartOver={null}
      outage={outage}
      provider={null}
    />,
  );

describe("an open conversation while eve is down", () => {
  test("says so in place of the loader, without waiting for the client to give up", () => {
    const shown = statusOf({ status: "resuming" }, down);
    assert.match(shown, new RegExp(COPILOT_UNREACHABLE_MESSAGE, "u"));
    assert.match(shown, /Try again/u);
    assert.doesNotMatch(shown, /Loading conversation/u);
  });

  test("says so under the messages it already shows", () => {
    const message = { id: "first", parts: [], role: "user" as const };
    const data = { ...snapshot.data, messages: [message] };
    assert.match(statusOf({ data, status: "resuming" }, down), /can't be reached/u);
  });

  test("keeps the loader while nothing says eve is down", () => {
    const shown = statusOf({ status: "resuming" }, reachable);
    assert.match(shown, /Loading conversation/u);
    assert.doesNotMatch(shown, /Try again/u);
  });

  const SERVER_FAILURES = [
    ["a stopped eve's bare 500", new ClientError(500, "Internal Server Error")],
    ["a gateway's 502", new ClientError(502, "Bad Gateway")],
    ["a 503 with no body", new ClientError(503, "")],
    [
      "a proxy's page of HTML",
      new ClientError(504, "<html></html>", { "content-type": "text/html" }),
    ],
  ] as const;

  for (const [name, error] of SERVER_FAILURES) {
    test(`shows ${name} as the same message and next step, once the client gives up`, () => {
      const shown = statusOf({ error, status: "error" }, reachable);
      assert.match(shown, new RegExp(COPILOT_UNREACHABLE_MESSAGE, "u"));
      assert.match(shown, /Try again/u);
      assert.doesNotMatch(shown, /Reconnect/u);
      assert.ok(!shown.includes(error.message), shown);
    });
  }

  test("a server failure outranks an older turn's failure in the stream", () => {
    const events: Agent["events"] = [
      {
        data: { code: "A", message: "An older failure.", sequence: 1, turnId: "turn" },
        meta: { at: "2026-11-07T00:00:00.000Z", id: "event" },
        type: "turn.failed",
      },
    ];
    const error = new ClientError(500, "Internal Server Error");
    const shown = statusOf({ error, events, status: "error" }, reachable);
    assert.match(shown, /can't be reached/u);
    assert.doesNotMatch(shown, /older failure/u);
  });

  test("a message that didn't go through is offered again", () => {
    const error = new ClientError(500, "Internal Server Error");
    assert.match(statusOf({ error, status: "error" }, reachable, ignore), /Try again/u);
  });

  test("retrying a failed stream asks after eve too, so the notice can go with it", () => {
    const calls: string[] = [];
    const status = ConversationStatus({
      agent: {
        ...snapshot,
        error: new ClientError(500, "Internal Server Error"),
        resume: () => {
          calls.push("resume");
          return Promise.resolve();
        },
        status: "error",
      },
      onResend: null,
      onStartOver: null,
      outage: { message: null, recheck: () => calls.push("recheck") },
      provider: null,
    });
    const { onRetry } = z.object({ onRetry: z.custom<() => void>() }).parse(status?.props);
    onRetry();
    assert.deepEqual(calls, ["recheck", "resume"]);
  });

  test("a request eve refused keeps its own words and Reconnect", () => {
    const error = new ClientError(403, "Your token has expired.");
    const shown = statusOf({ error, status: "error" }, reachable);
    assert.match(shown, /Your token has expired\./u);
    assert.match(shown, /Reconnect/u);
    assert.doesNotMatch(shown, /can't be reached/u);
  });
});

const welcome = (aiReady: boolean, outage: CopilotOutage) =>
  textOf(
    <CopilotWelcome
      aiReady={aiReady}
      aiStatusMessage="AI is not configured."
      onPick={ignore}
      outage={outage}
    />,
  );

describe("a new conversation while eve is down", () => {
  test("gives the suggestions over to the notice", () => {
    const shown = welcome(true, down);
    assert.match(shown, /can't be reached/u);
    assert.match(shown, /Try again/u);
    assert.doesNotMatch(shown, /Summarize my pipeline/u);
  });

  test("offers the suggestions while nothing says eve is down", () => {
    const shown = welcome(true, reachable);
    assert.match(shown, /Summarize my pipeline/u);
    assert.doesNotMatch(shown, /can't be reached/u);
  });

  test("asks for AI first, as eve being back wouldn't make it work", () => {
    const shown = welcome(false, down);
    assert.match(shown, /Set up AI to use the copilot/u);
    assert.doesNotMatch(shown, /can't be reached/u);
  });
});

const Message = () => useCopilotOutage().message ?? "reachable";

describe("useCopilotOutage", () => {
  test("is the plugin's message while it's unavailable", () => {
    const copilot = { state: "unavailable", stateMessage: COPILOT_UNREACHABLE_MESSAGE } as const;
    assert.match(textOf(<Message />, copilot), /can't be reached/u);
  });

  test("is nothing in any other state, or before the state is known", () => {
    const needsAi = { state: "needs_configuration", stateMessage: "AI is off." } as const;
    assert.equal(textOf(<Message />, needsAi), "reachable");
    assert.equal(textOf(<Message />, { state: "enabled", stateMessage: null }), "reachable");
    assert.equal(textOf(<Message />), "reachable");
  });
});

/** A browser's client, which keeps a read fresh for a while as the app's does; `answers` in turn. */
const browserReading = (t: TestContext, answers: readonly CopilotState[]) => {
  environmentManager.setIsServer(() => false);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  t.after(() => {
    client.clear();
    environmentManager.setIsServer(() => true);
  });
  let reads = 0;
  const query = copilotStateQuery(
    orpcReading(() => {
      const plugin = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      return plugin ? { plugin } : null;
    }),
  );
  return {
    open: async () => {
      const close = new QueryObserver(client, query).subscribe(ignore);
      await setImmediate();
      return close;
    },
    reads: () => reads,
    wait: async (ms: number) => {
      t.mock.timers.tick(ms);
      await setImmediate();
    },
  };
};

describe("the read behind the notice", () => {
  const unavailable = { state: "unavailable", stateMessage: COPILOT_UNREACHABLE_MESSAGE } as const;
  const enabled = { state: "enabled", stateMessage: null } as const;

  test("asks again by itself while the copilot is unavailable, until it isn't", async (t) => {
    const { open, reads, wait } = browserReading(t, [unavailable, unavailable, enabled]);
    const close = await open();
    assert.equal(reads(), 1);
    await wait(OUTAGE_RECHECK_MS - 1);
    assert.equal(reads(), 1);
    await wait(1);
    assert.equal(reads(), 2);
    await wait(OUTAGE_RECHECK_MS);
    assert.equal(reads(), 3);
    await wait(OUTAGE_RECHECK_MS * 3);
    assert.equal(reads(), 3);
    close();
  });

  test("never asks again by itself while the copilot is fine", async (t) => {
    const { open, reads, wait } = browserReading(t, [enabled]);
    const close = await open();
    await wait(OUTAGE_RECHECK_MS * 3);
    assert.equal(reads(), 1);
    close();
  });

  test("reads afresh each time a view opens", async (t) => {
    const { open, reads } = browserReading(t, [enabled]);
    const close = await open();
    close();
    const closeAgain = await open();
    assert.equal(reads(), 2);
    closeAgain();
  });
});
