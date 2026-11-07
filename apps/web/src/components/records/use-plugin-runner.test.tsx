import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { Activity, useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Run } from "@repo/contract/plugin/plugin-schema";
import { makeObject } from "@repo/plugin-sdk/testing";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { usePluginRunner } from "./use-plugin-runner";

const object = makeObject();
const runsKey = orpc.runs.list.queryKey({ input: { limit: 20, object: object.id } });
const recordKey = orpc.records.get.queryKey({ input: { object: object.id, recordId: "r1" } });

/** A run titled by its id: the toasts of a test's run are that test's alone. */
const runOf = (id: string, status: Run["status"]): Run => ({
  actionId: "fill",
  createdAt: "2026-11-06T00:00:00.000Z",
  error: null,
  finishedAt: null,
  id,
  objectId: object.id,
  pluginId: "ai-enrich",
  progress: { done: 1, label: null, total: 4 },
  result: null,
  startedAt: null,
  status,
  title: id,
});

/** How many toasts said that `run` finished, whether they still show or not. */
const announcementsOf = (run: Run) =>
  toast.getHistory().filter((shown) => "title" in shown && shown.title === `${run.title} finished`)
    .length;

/** A page of the object: the object's own, or one of its records, which both run through this. */
const Page = ({ onRuns }: { onRuns: (runs: readonly Run[]) => void }) => {
  const { runs } = usePluginRunner(object);
  useEffect(() => {
    onRuns(runs);
  }, [onRuns, runs]);
  return null;
};

/**
 * A tab holding the object's page and one of its records, as Next keeps them: a page left stays
 * in a hidden `Activity`. Opens on the object's page, with a record's read in the cache.
 */
const openTab = async (t: TestContext, prepare: (queryClient: QueryClient) => void) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(orpc.plugins.list.queryKey({ input: {} }), { plugins: [] });
  queryClient.setQueryData(orpc.plugins.listActions.queryKey({ input: { object: object.id } }), {
    actions: [],
  });
  queryClient.setQueryData(recordKey, {
    record: { cells: {}, id: "r1", values: {} },
    referenceLabels: {},
  });
  prepare(queryClient);

  const seen: (readonly Run[])[] = [];
  const onRuns = (runs: readonly Run[]) => seen.push(runs);
  const tree = (shown: "neither" | "object" | "record") => (
    <QueryClientProvider client={queryClient}>
      <Activity mode={shown === "object" ? "visible" : "hidden"}>
        <Page onRuns={onRuns} />
      </Activity>
      <Activity mode={shown === "record" ? "visible" : "hidden"}>
        <Page onRuns={onRuns} />
      </Activity>
    </QueryClientProvider>
  );
  const { render, unmount } = await mount(tree("object"));
  t.after(async () => {
    await unmount();
    queryClient.clear();
  });
  return {
    /** The server's next answer to the page's poll. */
    answer: (runs: Run[]) =>
      settled(() => queryClient.setQueryData(runsKey, { nextCursor: null, runs })),
    recordsReadAgain: () => queryClient.getQueryState(recordKey)?.isInvalidated,
    seen,
    show: (page: "neither" | "object" | "record") => render(tree(page)),
  };
};

const withRuns =
  (...runs: Run[]) =>
  (queryClient: QueryClient) =>
    queryClient.setQueryData(runsKey, { nextCursor: null, runs });

describe("usePluginRunner", () => {
  test("a run followed to its end is announced, and the records read again", async (t) => {
    const run = runOf("followed", "running");
    const tab = await openTab(t, withRuns(run));
    assert.deepEqual(tab.seen.at(-1), [run]);
    assert.equal(tab.recordsReadAgain(), false);

    await tab.answer([{ ...run, status: "completed" }]);
    assert.equal(announcementsOf(run), 1);
    assert.equal(tab.recordsReadAgain(), true);
  });

  test("two pages following a run announce its end once", async (t) => {
    const run = runOf("two-pages", "running");
    const tab = await openTab(t, withRuns(run));
    await tab.show("record");

    await tab.answer([{ ...run, status: "completed" }]);
    assert.equal(announcementsOf(run), 1);

    await tab.show("object");
    assert.equal(announcementsOf(run), 1, "the page shown again found it announced");
  });

  test("a run that ended with no page showing is announced when one shows again", async (t) => {
    const run = runOf("unseen", "running");
    const tab = await openTab(t, withRuns(run));
    await tab.show("neither");

    await tab.answer([{ ...run, status: "completed" }]);
    assert.equal(announcementsOf(run), 0);

    await tab.show("object");
    assert.equal(announcementsOf(run), 1);
  });

  test("the first answer to a page already open is its first look: it reads nothing again", async (t) => {
    const run = runOf("history", "completed");
    const answer = Promise.withResolvers<{ nextCursor: null; runs: Run[] }>();
    const tab = await openTab(t, (queryClient) => {
      void queryClient.prefetchQuery({ queryFn: () => answer.promise, queryKey: runsKey });
    });
    assert.deepEqual(tab.seen.at(-1), []);

    answer.resolve({ nextCursor: null, runs: [run] });
    await settledUntil(() => tab.seen.at(-1)?.length === 1);
    assert.equal(tab.recordsReadAgain(), false);
    assert.equal(announcementsOf(run), 0);
  });
});
