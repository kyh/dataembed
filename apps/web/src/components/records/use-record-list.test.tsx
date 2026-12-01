import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { CrmRecord, RecordPage } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { fakeFetch } from "#/test/fake-fetch.ts";

import type { ObjectViewQuery } from "./use-record-list.ts";
import { useRecordList } from "./use-record-list.ts";

const WORKSPACE = "acme-k3x9q0";

const row = (id: string, values: Record<string, JsonValue>) => ({ id, values });

const ada = row("1", { email: "ada@old.example", name: "Ada" });
const bob = row("2", { email: "bob@old.example", name: "Bob" });

const ALL: ObjectViewQuery = {
  filter: { conditions: [], join: "and" },
  object: "companies",
  search: "",
  sorts: [],
  timeZone: "UTC",
};

const rpcBody = z.object({ json: z.unknown() });
const listInput = z.object({ search: z.string() });

const pageOf = (records: CrmRecord[]) =>
  ({ nextCursor: null, records, referenceLabels: {}, total: null }) satisfies RecordPage;

const serve = () => {
  const saves: PromiseWithResolvers<Response>[] = [];
  const table = new Map([ada, bob].map((stored) => [stored.id, stored] as const));

  fakeFetch(async (url: string, init: RequestInit) => {
    const procedure = new URL(url).pathname.split("/").slice(-2).join(".");
    const input = rpcBody.parse(await new Response(init.body).json()).json;

    if (procedure === "records.list") {
      const { search } = listInput.parse(input);

      return await Promise.resolve(
        Response.json({
          json: pageOf([...table.values()].filter((listed) => listed.id === "1" || !search)),
        }),
      );
    }

    if (procedure === "records.update") {
      const save = Promise.withResolvers<Response>();
      saves.push(save);

      return await save.promise;
    }

    return await Promise.resolve(Response.json({ json: {} }));
  });

  const answerOf = (index: number) => {
    const save = saves[index];
    assert.ok(save, `save ${index} was sent`);

    return save;
  };

  return {
    refuse: (index: number) => {
      answerOf(index).resolve(
        Response.json(
          { json: { code: "BAD_REQUEST", defined: false, message: "Refused", status: 400 } },
          { status: 400 },
        ),
      );
    },
    store: (index: number, records: CrmRecord[]) => {
      for (const record of records) {
        table.set(record.id, record);
      }

      answerOf(index).resolve(Response.json({ json: { activityIds: [], records } }));
    },
  };
};

const openList = async (t: TestContext) => {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Infinity },
  });
  const lists: ReturnType<typeof useRecordList>[] = [];

  const List = ({ params }: { params: ObjectViewQuery }) => {
    lists.push(useRecordList(params, { labelPlural: "Companies", labelSingular: "Company" }));

    return null;
  };

  const ui = (params: ObjectViewQuery) => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={WORKSPACE}>
        <List params={params} />
      </WorkspaceSlug>
    </QueryClientProvider>
  );

  const page = await mount(ui(ALL));

  t.onTestFinished(async () => {
    await page.unmount();
    queryClient.clear();
  });

  const list = () => {
    const shown = lists.at(-1);
    assert.ok(shown, "the list rendered");

    return shown;
  };

  await settledUntil(() => list().rows.length > 0);

  return {
    idle: async () => {
      await settledUntil(() => queryClient.isMutating() === 0);
    },
    list,
    queryClient,
    show: async (params: ObjectViewQuery) => {
      await page.render(ui(params));
    },
  };
};

describe("the grid's saves", () => {
  test("an edit shows at once, a refused one goes, and a stored one stays", async (t) => {
    const server = serve();
    const grid = await openList(t);

    await settled(() => {
      grid.list().update([{ recordId: "1", values: { name: "Ada L" } }]);
    });
    await settled(() => {
      grid.list().update([{ recordId: "2", values: { name: "Bob B" } }]);
    });
    assert.deepEqual(grid.list().rows, [
      row("1", { ...ada.values, name: "Ada L" }),
      row("2", { ...bob.values, name: "Bob B" }),
    ]);

    await settled(() => {
      server.refuse(1);
    });
    await settledUntil(() => grid.list().rows[1]?.values.name === "Bob");
    assert.deepEqual(grid.list().rows, [row("1", { ...ada.values, name: "Ada L" }), bob]);

    const stored = row("1", { ...ada.values, name: "Ada L (stored)" });
    await settled(() => {
      server.store(0, [stored]);
    });
    await grid.idle();
    assert.deepEqual(grid.list().rows, [stored, bob]);
  });

  test("an answer lands on the read the grid shows now, as well as the one it started on", async (t) => {
    const server = serve();
    const grid = await openList(t);

    await settled(() => {
      grid.list().update([{ recordId: "1", values: { name: "Ada L" } }]);
    });
    await grid.show({ ...ALL, search: "a" });
    await settledUntil(() => grid.list().rows.length === 1);
    assert.deepEqual(grid.list().rows, [row("1", { ...ada.values, name: "Ada L" })]);

    const stored = row("1", { ...ada.values, name: "Ada L" });
    await settled(() => {
      server.store(0, [stored]);
    });
    await grid.idle();

    const reads = grid.queryClient
      .getQueryCache()
      .findAll({ queryKey: orpc.records.list.key() })
      .map((read) => read.state.data);

    assert.deepEqual(reads, [pagesWith([stored, bob]), pagesWith([stored])]);
  });
});

const pagesWith = (rows: CrmRecord[]) => ({ pageParams: [undefined], pages: [pageOf(rows)] });
