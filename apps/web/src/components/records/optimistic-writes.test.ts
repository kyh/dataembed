import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { orpc } from "@/orpc/client";

import { listRows, optimisticWrites, recordRow } from "./optimistic-writes";

const WORKSPACE = "acme-k3x9q0";

const row = (id: string, values: Record<string, JsonValue>): RecordRow => ({ id, values });

const listKey = (search: string) =>
  orpc.records.list.infiniteOptions({
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      cursor,
      object: "companies",
      search,
      workspace: WORKSPACE,
    }),
  }).queryKey;

const recordKey = (recordId: string) =>
  orpc.records.get.queryKey({ input: { object: "companies", recordId, workspace: WORKSPACE } });

const pagesOf = (pages: RecordRow[][]) => ({
  pageParams: pages.map((_rows, index) => (index === 0 ? undefined : String(index))),
  pages: pages.map((rows) => ({ nextCursor: null, referenceLabels: {}, rows, total: null })),
});

const gridKey = listKey("");

const showGrid = (pages: RecordRow[][]) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(gridKey, pagesOf(pages));
  const writes = optimisticWrites(queryClient, gridKey, listRows);
  const shown = () => queryClient.getQueryData(gridKey)?.pages.map((page) => page.rows);
  return { shown, writes };
};

const showRecords = (records: RecordRow[]) => {
  const queryClient = new QueryClient();
  for (const record of records) {
    queryClient.setQueryData(recordKey(record.id), { record, referenceLabels: {} });
  }
  const open = (recordId: string) => optimisticWrites(queryClient, recordKey(recordId), recordRow);
  const shown = (recordId: string) => queryClient.getQueryData(recordKey(recordId))?.record;
  return { open, shown };
};

const ada = row("1", { email: "ada@old.example", name: "Ada" });
const bob = row("2", { email: "bob@old.example", name: "Bob" });
const cy = row("3", { email: "cy@old.example", name: "Cy" });

describe("a grid's saves", () => {
  test("a save shows at once, then its stored row; rows on other pages stay", async () => {
    const { shown, writes } = showGrid([[ada, bob], [cy]]);
    const save = await writes.start([{ recordId: "3", values: { name: "Cy!" } }]);
    assert.deepEqual(shown(), [[ada, bob], [row("3", { ...cy.values, name: "Cy!" })]]);
    const stored = row("3", { ...cy.values, name: "Cy! (stored)" });
    writes.stored(save, [stored]);
    assert.deepEqual(shown(), [[ada, bob], [stored]]);
  });

  test("two saves on one row: the first answer keeps the second edit until it answers", async () => {
    const { shown, writes } = showGrid([[ada, bob]]);
    const name = await writes.start([{ recordId: "1", values: { name: "Ada L" } }]);
    const email = await writes.start([{ recordId: "1", values: { email: "ada@new.example" } }]);
    writes.stored(name, [row("1", { email: "ada@old.example", name: "Ada L" })]);
    assert.deepEqual(shown(), [[row("1", { email: "ada@new.example", name: "Ada L" }), bob]]);
    const stored = row("1", { email: "ada@new.example", name: "Ada L." });
    writes.stored(email, [stored]);
    assert.deepEqual(shown(), [[stored, bob]]);
  });

  test("a paste's answer replaces each row it stored but one another save still writes", async () => {
    const { shown, writes } = showGrid([[ada, bob, cy]]);
    const paste = await writes.start([
      { recordId: "1", values: { name: "A" } },
      { recordId: "2", values: { name: "B" } },
    ]);
    const edit = await writes.start([{ recordId: "2", values: { email: "b@new.example" } }]);
    const storedAda = row("1", { email: "ada@old.example", name: "A (stored)" });
    writes.stored(paste, [storedAda, row("2", { email: "bob@old.example", name: "B (stored)" })]);
    assert.deepEqual(shown(), [[storedAda, row("2", { email: "b@new.example", name: "B" }), cy]]);
    writes.refused(edit);
    assert.deepEqual(shown(), [[storedAda, row("2", { email: "bob@old.example", name: "B" }), cy]]);
  });

  test("a refused save takes back only its fields, where they still show its value", async () => {
    const { shown, writes } = showGrid([[ada, bob]]);
    const first = await writes.start([{ recordId: "1", values: { name: "Ada L" } }]);
    const second = await writes.start([
      { recordId: "1", values: { email: "ada@new.example" } },
      { recordId: "2", values: { name: "Bob B" } },
    ]);
    await writes.start([{ recordId: "1", values: { name: "Ada Lovelace" } }]);
    writes.refused(first);
    assert.deepEqual(shown(), [
      [
        row("1", { email: "ada@new.example", name: "Ada Lovelace" }),
        row("2", { email: "bob@old.example", name: "Bob B" }),
      ],
    ]);
    writes.refused(second);
    assert.deepEqual(shown(), [
      [row("1", { email: "ada@old.example", name: "Ada Lovelace" }), bob],
    ]);
  });

  test("a field with no value before goes; structured values compare by content", async () => {
    const { shown, writes } = showGrid([[row("1", { tags: ["a"] })]]);
    const save = await writes.start([{ recordId: "1", values: { note: "x", tags: ["a", "b"] } }]);
    writes.refused(save);
    assert.deepEqual(shown(), [[row("1", { tags: ["a"] })]]);
  });

  test("a save settles once: refusing it after its answer changes nothing", async () => {
    const { shown, writes } = showGrid([[ada]]);
    const save = await writes.start([{ recordId: "1", values: { name: "Ada L" } }]);
    const stored = row("1", { email: "ada@old.example", name: "Ada L" });
    writes.stored(save, [stored]);
    writes.refused(save);
    assert.deepEqual(shown(), [[stored]]);
  });

  test("values that don't parse show nothing, and the answer still replaces the row", async () => {
    const { shown, writes } = showGrid([[ada, bob]]);
    const save = await writes.start([{ recordId: "1", values: { "": "Ada?" } }]);
    assert.deepEqual(shown(), [[ada, bob]]);
    const stored = row("1", { email: "ada@old.example", name: "Ada (stored)" });
    writes.stored(save, [stored]);
    assert.deepEqual(shown(), [[stored, bob]]);
  });
});

describe("a read that moved on", () => {
  test("an answer lands on the read the grid shows now, as well as the one it started on", async () => {
    const queryClient = new QueryClient();
    const searchedKey = listKey("a");
    queryClient.setQueryData(gridKey, pagesOf([[ada, bob]]));
    const save = await optimisticWrites(queryClient, gridKey, listRows).start([
      { recordId: "1", values: { name: "Ada L" } },
    ]);
    queryClient.setQueryData(searchedKey, pagesOf([[ada]]));
    const stored = row("1", { email: "ada@old.example", name: "Ada L" });
    optimisticWrites(queryClient, searchedKey, listRows).stored(save, [stored]);
    assert.deepEqual(queryClient.getQueryData(searchedKey)?.pages[0]?.rows, [stored]);
    assert.deepEqual(queryClient.getQueryData(gridKey)?.pages[0]?.rows, [stored, bob]);
  });
});

describe("record pages' saves", () => {
  test("a save to another record doesn't hold this one's answer", async () => {
    const { open, shown } = showRecords([ada, bob]);
    const page = open("1");
    await open("2").start([{ recordId: "2", values: { name: "Bob B" } }]);
    const save = await page.start([{ recordId: "1", values: { name: "Ada L" } }]);
    const stored = row("1", { email: "ada@old.example", name: "Ada L (stored)" });
    page.stored(save, [stored]);
    assert.deepEqual(shown("1"), stored);
  });

  test("the page and a peek of one record share its saves", async () => {
    const { open, shown } = showRecords([ada]);
    const page = open("1");
    const name = await page.start([{ recordId: "1", values: { name: "Ada L" } }]);
    await open("1").start([{ recordId: "1", values: { email: "ada@new.example" } }]);
    page.stored(name, [row("1", { email: "ada@old.example", name: "Ada L" })]);
    assert.deepEqual(shown("1"), row("1", { email: "ada@new.example", name: "Ada L" }));
  });
});
