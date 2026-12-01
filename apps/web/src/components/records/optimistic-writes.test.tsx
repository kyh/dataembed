import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { CrmRecord, RecordPage } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { mount, settled } from "@repo/ui/test/client-render";
import {
  MutationObserver,
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { orpc } from "#/orpc/client.ts";

import {
  inOneRecord,
  inRecordPages,
  storeRecords,
  usePendingValues,
  withPendingValues,
} from "./optimistic-writes.ts";

const WORKSPACE = "acme-k3x9q0";
const OBJECT = "companies";

const row = (id: string, values: Record<string, JsonValue>) => ({ id, values });

const listOptions = (search: string) =>
  orpc.records.list.infiniteOptions({
    enabled: false,
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      cursor,
      object: OBJECT,
      search,
      workspace: WORKSPACE,
    }),
  });

const gridKey = listOptions("").queryKey;

const recordOptions = (recordId: string) =>
  orpc.records.get.queryOptions({
    enabled: false,
    input: { object: OBJECT, recordId, workspace: WORKSPACE },
  });

const pagesOf = (pages: CrmRecord[][]) => ({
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

const open = async (t: TestContext, pages: CrmRecord[][], records: CrmRecord[] = []) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(gridKey, pagesOf(pages));

  for (const record of records) {
    queryClient.setQueryData(recordOptions(record.id).queryKey, { record, referenceLabels: {} });
  }

  const grids: (CrmRecord[][] | undefined)[] = [];
  const pagesShown: (CrmRecord | undefined)[] = [];

  const Grid = () => {
    const { data } = useInfiniteQuery(listOptions(""));
    const pending = usePendingValues({ object: OBJECT, workspace: WORKSPACE });
    grids.push(
      data?.pages.map((listed) =>
        listed.records.map((loaded) => withPendingValues(loaded, pending)),
      ),
    );

    return null;
  };

  const RecordPageOf = ({ recordId }: { recordId: string }) => {
    const { data } = useQuery(recordOptions(recordId));
    const pending = usePendingValues({ object: OBJECT, workspace: WORKSPACE });
    pagesShown.push(data && withPendingValues(data.record, pending));

    return null;
  };

  const view = await mount(
    <QueryClientProvider client={queryClient}>
      <Grid />
      {records.map((record) => (
        <RecordPageOf key={record.id} recordId={record.id} />
      ))}
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await view.unmount();
    queryClient.clear();
  });

  const saving = async (save: Save) => {
    const answer = Promise.withResolvers<null>();

    const done = new MutationObserver(queryClient, {
      mutationFn: async (_save: Save) => await answer.promise,
      mutationKey: orpc.records.update.mutationKey(),
    })
      .mutate(save)
      .catch(() => null);

    await settled();

    const answered = async (end: () => void) => {
      await settled(end);
      await done;
      await settled();
    };

    return {
      refused: async () => {
        await answered(() => {
          answer.reject(new Error("refused"));
        });
      },
      stored: async (stored: CrmRecord[]) => {
        await answered(() => {
          storeRecords(queryClient, gridKey, inRecordPages, stored);
          answer.resolve(null);
        });
      },
    };
  };

  return {
    edit: async (recordId: string, values: Record<string, JsonValue>) =>
      await saving({ object: OBJECT, records: [{ recordId, values }], workspace: WORKSPACE }),
    grid: () => grids.at(-1),
    page: () => pagesShown.at(-1),
    paste: async (updates: SavedValues[]) =>
      await saving({ object: OBJECT, records: updates, workspace: WORKSPACE }),
    queryClient,
    saving,
  };
};

describe("a grid's pending saves", () => {
  test("a save shows at once, then its stored row; rows on other pages stay", async (t) => {
    const { grid, paste } = await open(t, [[ada, bob], [cy]]);
    const save = await paste([{ recordId: "3", values: { name: "Cy!" } }]);
    assert.deepEqual(grid(), [[ada, bob], [row("3", { ...cy.values, name: "Cy!" })]]);
    const stored = row("3", { ...cy.values, name: "Cy! (stored)" });
    await save.stored([stored]);
    assert.deepEqual(grid(), [[ada, bob], [stored]]);
  });

  test("a refused save disappears by itself", async (t) => {
    const { edit, grid } = await open(t, [[ada, bob]]);
    const save = await edit("1", { name: "Ada L" });
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada L" }), bob]]);
    await save.refused();
    assert.deepEqual(grid(), [[ada, bob]]);
  });

  test("two saves to one cell show the latest; the latest refused, the earlier", async (t) => {
    const { edit, grid } = await open(t, [[ada]]);
    const first = await edit("1", { name: "Ada L" });
    const second = await edit("1", { name: "Ada Lovelace" });
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada Lovelace" })]]);
    await second.refused();
    assert.deepEqual(grid(), [[row("1", { ...ada.values, name: "Ada L" })]]);
    const stored = row("1", { ...ada.values, name: "Ada L" });
    await first.stored([stored]);
    assert.deepEqual(grid(), [[stored]]);
  });

  test("two saves on one row: the first answer keeps the second edit until it answers", async (t) => {
    const { edit, grid } = await open(t, [[ada, bob]]);
    const name = await edit("1", { name: "Ada L" });
    const email = await edit("1", { email: "ada@new.example" });
    await name.stored([row("1", { email: "ada@old.example", name: "Ada L" })]);
    assert.deepEqual(grid(), [[row("1", { email: "ada@new.example", name: "Ada L" }), bob]]);
    const stored = row("1", { email: "ada@new.example", name: "Ada L." });
    await email.stored([stored]);
    assert.deepEqual(grid(), [[stored, bob]]);
  });

  test("a paste's answer replaces each row it stored, under a save still pending", async (t) => {
    const { edit, grid, paste } = await open(t, [[ada, bob, cy]]);

    const pasted = await paste([
      { recordId: "1", values: { name: "A" } },
      { recordId: "2", values: { name: "B" } },
    ]);

    const edited = await edit("2", { email: "b@new.example" });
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
    const { edit, grid, paste } = await open(t, [[ada, bob]]);
    const first = await edit("1", { name: "Ada L" });

    const second = await paste([
      { recordId: "1", values: { email: "ada@new.example" } },
      { recordId: "2", values: { name: "Bob B" } },
    ]);

    await edit("1", { name: "Ada Lovelace" });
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
    const { edit, grid } = await open(t, [[row("1", { tags: ["a"] })]]);
    const save = await edit("1", { note: "x", tags: ["a", "b"] });
    assert.deepEqual(grid(), [[row("1", { note: "x", tags: ["a", "b"] })]]);
    await save.refused();
    assert.deepEqual(grid(), [[row("1", { tags: ["a"] })]]);
  });

  test("values that don't parse show nothing, and the rest of a paste still shows", async (t) => {
    const { grid, paste } = await open(t, [[ada, bob]]);

    const save = await paste([
      { recordId: "1", values: { "": "Ada?" } },
      { recordId: "2", values: { name: "Bob B" } },
    ]);

    assert.deepEqual(grid(), [[ada, row("2", { ...bob.values, name: "Bob B" })]]);
    const stored = row("1", { email: "ada@old.example", name: "Ada (stored)" });
    await save.stored([stored]);
    assert.deepEqual(grid(), [[stored, bob]]);
  });

  test("a save to a record on a page not loaded shows once the page loads", async (t) => {
    const { edit, grid, queryClient } = await open(t, [[ada]]);
    const save = await edit("2", { name: "Bob B" });
    assert.deepEqual(grid(), [[ada]]);
    await settled(() => {
      queryClient.setQueryData(gridKey, pagesOf([[ada], [bob]]));
    });
    assert.deepEqual(grid(), [[ada], [row("2", { ...bob.values, name: "Bob B" })]]);
    const unloaded = listOptions("b").queryKey;
    storeRecords(queryClient, unloaded, inRecordPages, [bob]);
    assert.equal(queryClient.getQueryData(unloaded), undefined);
    await save.refused();
    assert.deepEqual(grid(), [[ada], [bob]]);
  });

  test("another object's or workspace's saves don't show", async (t) => {
    const { grid, saving } = await open(t, [[ada]]);
    await saving({ object: "people", records: renamed("X"), workspace: WORKSPACE });
    await saving({ object: OBJECT, records: renamed("Y"), workspace: "o-k3x9q0" });
    assert.deepEqual(grid(), [[ada]]);
  });
});

describe("a record page's pending saves", () => {
  test("the grid, the record page and the record sheet share one record's saves", async (t) => {
    const { edit, grid, page, paste } = await open(t, [[ada, bob]], [ada]);
    await edit("1", { name: "Ada L" });
    await paste([{ recordId: "1", values: { email: "ada@new.example" } }]);
    const both = row("1", { email: "ada@new.example", name: "Ada L" });
    assert.deepEqual(page(), both);
    assert.deepEqual(grid(), [[both, bob]]);
  });

  test("a stored record replaces the record a page shows", (t) => {
    const queryClient = new QueryClient();
    t.onTestFinished(() => {
      queryClient.clear();
    });
    const { queryKey } = recordOptions("1");
    queryClient.setQueryData(queryKey, { record: ada, referenceLabels: {} });
    const stored = row("1", { ...ada.values, name: "Ada (stored)" });
    storeRecords(queryClient, queryKey, inOneRecord, [bob, stored]);
    assert.deepEqual(queryClient.getQueryData(queryKey)?.record, stored);
  });
});
