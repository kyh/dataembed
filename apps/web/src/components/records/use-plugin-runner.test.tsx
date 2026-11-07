import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";

import { QueryClientProvider } from "@tanstack/react-query";

import type { Run } from "@repo/contract/plugin/plugin-schema";
import { makeObject } from "@repo/plugin-sdk/testing";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { usePluginRunner } from "./use-plugin-runner";

const object = makeObject();

const filling: Run = {
  actionId: "fill",
  createdAt: "2026-11-06T00:00:00.000Z",
  error: null,
  finishedAt: null,
  id: "r1",
  objectId: object.id,
  pluginId: "ai-enrich",
  progress: { done: 1, label: null, total: 4 },
  result: null,
  startedAt: null,
  status: "running",
  title: "Fill column",
};

/** A page of the object: the object's own, or one of its records, which both run through this. */
const Page = () => {
  const { runs } = usePluginRunner(object);
  return <output>{runs.map((run) => run.id).join(",")}</output>;
};

describe("usePluginRunner", () => {
  test("every page with a runner follows the object's runs", () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(orpc.runs.list.queryKey({ input: { limit: 20, object: object.id } }), {
      nextCursor: null,
      runs: [filling],
    });

    const html = renderToString(
      <QueryClientProvider client={queryClient}>
        <Page />
      </QueryClientProvider>,
    );

    assert.ok(html.includes("<output>r1</output>"));
  });
});
