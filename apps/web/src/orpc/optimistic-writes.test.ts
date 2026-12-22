import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import type { DataRecord } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import {
  inOneRecord,
  inRecordPages,
  pendingSaves,
  pendingValuesOf,
  recordListOptions,
  storeRecords,
  withPendingValues,
} from "@repo/plugin-sdk/records";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";

const WORKSPACE = "acme-k3x9q0";
const OBJECT = "companies";
const SCOPE = { object: OBJECT, workspace: WORKSPACE };

const row = (id: string, values: Record<string, JsonValue>) => ({ id, values });

const listKey = (search: string, stage?: string) =>
  recordListOptions(orpc, {
    ...SCOPE,
    filter: { conditions: [], join: "and" },
    group: stage === undefined ? undefined : { field: "stage", value: stage },
    limit: 100,
    search,
    sorts: [],
    timeZone: "UTC",
  }).queryKey;

const gridKey = listKey("");

test("board columns cache their pages separately from the grid and each other", () => {
  const cache = new QueryClient();
  const won = { pageParams: [], pages: [] };
  cache.setQueryData(listKey("", "won"), won);
  assert.equal(cache.getQueryData(gridKey), undefined);
  assert.equal(cache.getQueryData(listKey("", "lost")), undefined);
  assert.equal(cache.getQueryData(listKey("", "won")), won);
});

const recordKey = (recordId: string) =>
  orpc.records.get.queryOptions({ input: { object: OBJECT, recordId, workspace: WORKSPACE } })
    .queryKey;

const pagesOf = (pages: DataRecord[][]) => ({
  pageParams: pages.map((_rows, index) => (index === 0 ? undefined : String(index))),
  pages: pages.map((records) => ({ nextCursor: null, records, referenceLabels: {}, total: null })),
});

const ada = row("1", { email: "ada@old.example", name: "Ada" });
const bob = row("2", { email: "bob@old.example", name: "Bob" });
const cy = row("3", { email: "cy@old.example", name: "Cy" });

interface SavedValues {
  recordId: string;
  values: Record<string, JsonValue>;
}

interface Save {
  object: string;
  records: SavedValues[];
  workspace: string;
}

const renamed = (name: string) => [{ recordId: "1", values: { name } }];

const open = (t: TestContext, pages: DataRecord[][]) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(gridKey, pagesOf(pages));
  t.after(() => {
    queryClient.clear();
  });

  const pending = () =>
    pendingValuesOf(
      queryClient
        .getMutationCache()
        .findAll(pendingSaves(orpc))
        .map((mutation) => mutation.state.variables),
      SCOPE,
    );

  const saving = (save: Save) => {
    const answer = Promise.withResolvers<null>();

    const done = new MutationObserver(queryClient, {
      mutationFn: async (_save: Save) => await answer.promise,
      mutationKey: orpc.records.update.mutationKey(),
    })
      .mutate(save)
      .catch(() => null);

    return {
      refused: async () => {
        answer.reject(new Error("refused"));
        await done;
      },
      stored: async (stored: DataRecord[]) => {
        storeRecords(queryClient, gridKey, inRecordPages, stored);
        answer.resolve(null);
        await done;
      },
    };
  };

  return {
    edit: (recordId: string, values: Record<string, JsonValue>) =>
      saving({ object: OBJECT, records: [{ recordId, values }], workspace: WORKSPACE }),
    grid: () => {
      const shown = pending();

      return queryClient
        .getQueryData(gridKey)
        ?.pages.map((page) => page.records.map((record) => withPendingValues(record, shown)));
    },
    page: (record: DataRecord) => withPendingValues(record, pending()),
    paste: (updates: SavedValues[]) =>
      saving({ object: OBJECT, records: updates, workspace: WORKSPACE }),
    queryClient,
    saving,
  };
};

describe("a grid's pending saves", () => {
  test("a save shows at once, then its stored row; rows on other pages stay", async (t) => {
    const { grid, paste } = open(t, [[ada, bob], [cy]]);
    const save = paste([{ recordId: "3", values: { name: "Cy!" } }]);
    assert.deepEqual(grid(), [[ada, bob], [row("3", { ...cy.values, name: "Cy!" })]]);
    const stored = row("3", { ...cy.values, name: "Cy! (stored)" });
    await save.stored([stored]);
    assert.deepEqual(grid(), [[ada, bob], [stored]]);
  });

  test("a refused save disappears by itself", async (t) => {
    const { edit, grid } = open(t, [[ada, bob]]);
    const save = edit("1", { name: "Ada L" });
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada L" }), bob]]);
    await save.refused();
    assert.deepEqual(grid(), [[ada, bob]]);
  });

  test("two saves to one cell show the latest; the latest refused, the earlier", async (t) => {
    const { edit, grid } = open(t, [[ada]]);
    const first = edit("1", { name: "Ada L" });
    const second = edit("1", { name: "Ada Lovelace" });
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada Lovelace" })]]);
    await second.refused();
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada L" })]]);
    const stored = row("1", { ...ada.values, name: "Ada L" });
    await first.stored([stored]);
    assert.deepEqual(grid(), [[stored]]);
  });

  test("two saves on one row: the first answer keeps the second edit until it answers", async (t) => {
    const { edit, grid } = open(t, [[ada, bob]]);
    const name = edit("1", { name: "Ada L" });
    const email = edit("1", { email: "ada@new.example" });
    await name.stored([row("1", { email: "ada@old.example", name: "Ada L" })]);
    assert.deepEqual(grid(), [[row("1", { email: "ada@new.example", name: "Ada L" }), bob]]);
    const stored = row("1", { email: "ada@new.example", name: "Ada L." });
    await email.stored([stored]);
    assert.deepEqual(grid(), [[stored, bob]]);
  });

  test("a paste's answer replaces each row it stored, under a save still pending", async (t) => {
    const { edit, grid, paste } = open(t, [[ada, bob, cy]]);

    const pasted = paste([
      { recordId: "1", values: { name: "A" } },
      { recordId: "2", values: { name: "B" } },
    ]);

    const edited = edit("2", { email: "b@new.example" });
    const storedAda = row("1", { email: "ada@old.example", name: "A (stored)" });
    const storedBob = row("2", { email: "bob@old.example", name: "B (stored)" });
    await pasted.stored([storedAda, storedBob]);
    assert.deepEqual(grid(), [
      [storedAda, row("2", { email: "b@new.example", name: "B (stored)" }), cy],
    ]);
    await edited.refused();
    assert.deepEqual(grid(), [[storedAda, storedBob, cy]]);
  });

  test("a refused save takes back only its own values; a later save's stay", async (t) => {
    const { edit, grid, paste } = open(t, [[ada, bob]]);
    const first = edit("1", { name: "Ada L" });

    const second = paste([
      { recordId: "1", values: { email: "ada@new.example" } },
      { recordId: "2", values: { name: "Bob B" } },
    ]);

    edit("1", { name: "Ada Lovelace" });
    await first.refused();
    assert.deepEqual(grid(), [
      [
        row("1", { email: "ada@new.example", name: "Ada Lovelace" }),
        row("2", { email: "bob@old.example", name: "Bob B" }),
      ],
    ]);
    await second.refused();
    assert.deepEqual(grid(), [[row("1", { email: "ada@old.example", name: "Ada Lovelace" }), bob]]);
  });

  test("a field with no value before goes; structured values show whole", async (t) => {
    const { edit, grid } = open(t, [[row("1", { tags: ["a"] })]]);
    const save = edit("1", { note: "x", tags: ["a", "b"] });
    assert.deepEqual(grid(), [[row("1", { note: "x", tags: ["a", "b"] })]]);
    await save.refused();
    assert.deepEqual(grid(), [[row("1", { tags: ["a"] })]]);
  });

  test("values that don't parse show nothing, and the rest of a paste still shows", async (t) => {
    const { grid, paste } = open(t, [[ada, bob]]);

    const save = paste([
      { recordId: "1", values: { "": "Ada?" } },
      { recordId: "2", values: { name: "Bob B" } },
    ]);

    assert.deepEqual(grid(), [[ada, row("2", { ...bob.values, name: "Bob B" })]]);
    const stored = row("1", { email: "ada@old.example", name: "Ada (stored)" });
    await save.stored([stored]);
    assert.deepEqual(grid(), [[stored, bob]]);
  });

  test("a save to a record on a page not loaded shows once the page loads", async (t) => {
    const { edit, grid, queryClient } = open(t, [[ada]]);
    const save = edit("2", { name: "Bob B" });
    assert.deepEqual(grid(), [[ada]]);
    queryClient.setQueryData(gridKey, pagesOf([[ada], [bob]]));
    assert.deepEqual(grid(), [[ada], [row("2", { ...bob.values, name: "Bob B" })]]);
    const unloaded = listKey("b");
    storeRecords(queryClient, unloaded, inRecordPages, [bob]);
    assert.equal(queryClient.getQueryData(unloaded), undefined);
    await save.refused();
    assert.deepEqual(grid(), [[ada], [bob]]);
  });

  test("another object's or workspace's saves don't show", (t) => {
    const { grid, saving } = open(t, [[ada]]);
    saving({ object: "people", records: renamed("X"), workspace: WORKSPACE });
    saving({ object: OBJECT, records: renamed("Y"), workspace: "o-k3x9q0" });
    assert.deepEqual(grid(), [[ada]]);
  });
});

describe("a record page's pending saves", () => {
  test("the grid, the record page and the record sheet share one record's saves", (t) => {
    const { edit, grid, page, paste } = open(t, [[ada, bob]]);
    edit("1", { name: "Ada L" });
    paste([{ recordId: "1", values: { email: "ada@new.example" } }]);
    const both = row("1", { email: "ada@new.example", name: "Ada L" });
    assert.deepEqual(page(ada), both);
    assert.deepEqual(grid(), [[both, bob]]);
  });

  test("a stored record replaces the record a page shows", (t) => {
    const queryClient = new QueryClient();
    t.after(() => {
      queryClient.clear();
    });
    const queryKey = recordKey("1");
    queryClient.setQueryData(queryKey, { record: ada, referenceLabels: {} });
    const stored = row("1", { ...ada.values, name: "Ada (stored)" });
    storeRecords(queryClient, queryKey, inOneRecord, [bob, stored]);
    assert.deepEqual(queryClient.getQueryData(queryKey)?.record, stored);
  });
});
