import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MutationOptions, QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { boardOptions } from "../manifest";
import type { BoardOptions } from "../manifest";
import { BoardView } from "./board-view";
import type { ColumnPages } from "./move";

const makeSelect = (overrides: Partial<Attribute> = {}) =>
  makeAttribute({
    config: {
      options: [
        { color: "gray", label: "Lead", value: "lead" },
        { color: "blue", label: "Proposal", value: "proposal" },
      ],
    },
    filterVariant: "select",
    id: "stage",
    label: "Stage",
    slug: "stage",
    type: "select",
    ...overrides,
  });

const NAME = makeAttribute({ slug: "name" });

const columnKey = (value: string | null) => ["records", "list", value] satisfies QueryKey;

const columnPages = (rows: RecordRow[]) =>
  ({
    pageParams: [undefined],
    pages: [
      {
        nextCursor: null,
        referenceLabels: {},
        rows,
        total: { count: rows.length, kind: "exact" },
      },
    ],
  }) satisfies ColumnPages;

interface ColumnInput {
  group: { value: string | null };
}

const orpc = new Proxy(fakeHost().orpc, {
  get: (_utils, namespace) =>
    namespace === "records"
      ? {
          create: { mutationOptions: (options: MutationOptions) => options },
          list: {
            infiniteOptions: ({ input }: { input: (cursor?: string) => ColumnInput }) => ({
              getNextPageParam: () => null,
              initialPageParam: undefined,
              queryFn: () => columnPages([]),
              queryKey: columnKey(input().group.value),
            }),
          },
          update: { mutationOptions: (options: MutationOptions) => options },
        }
      : undefined,
});

const Pass = ({ children }: { children?: ReactNode }) => children;
const Header = () => null;
const Table = ({ notice }: { notice?: ReactNode }) => <div data-table="">{notice}</div>;

const render = (
  queryClient: QueryClient,
  attributes: readonly Attribute[],
  options: BoardOptions | null,
) =>
  renderToString(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={fakeHost({ orpc })}>
        <BoardView
          attributes={attributes}
          config={emptyViewConfig()}
          Header={Header}
          object={makeObject()}
          objects={new Map()}
          onConfigChange={() => null}
          onEditField={() => null}
          onOptionsChange={() => null}
          onSelectionChange={() => null}
          options={options}
          Original={Table}
          query={{
            filter: { conditions: [], join: "and" },
            search: "",
            sorts: [],
            timeZone: "UTC",
          }}
          Toolbar={Pass}
          view={{
            config: emptyViewConfig(),
            id: "pipeline",
            mine: [],
            name: "Pipeline",
            objectId: "object-1",
            position: 0,
            type: "kanban/board",
            typeState: "available",
          }}
        />
      </PluginHostContext>
    </QueryClientProvider>,
  );

const GONE = "group-by field is gone";
const onStage = boardOptions.parse({ groupBy: "stage" });

describe("a board's group-by field", () => {
  test("that is hidden still groups the board, and the toolbar still names it", () => {
    const html = render(new QueryClient(), [NAME, makeSelect({ isHidden: true })], onStage);
    assert.doesNotMatch(html, new RegExp(GONE, "u"));
    assert.doesNotMatch(html, /data-table/u);
    assert.match(html, /aria-label="Lead, loading"/u);
    assert.match(html, /data-slot="skeleton"/u);
    assert.match(html, /Group by: Stage/u);
  });

  test("that is deleted shows the table, with a picker for another", () => {
    const html = render(
      new QueryClient(),
      [NAME, makeSelect({ id: "phase", label: "Phase", slug: "phase" })],
      onStage,
    );

    assert.match(html, /data-table/u);
    assert.match(html, new RegExp(GONE, "u"));
    assert.doesNotMatch(html, /Add a select field/u);
  });

  test("that is no longer a select shows the table", () => {
    const html = render(new QueryClient(), [NAME, makeSelect({ filterVariant: "text" })], onStage);
    assert.match(html, /data-table/u);
    assert.match(html, /Add a select field to group by/u);
  });

  test("the picker never offers a hidden select", () => {
    const html = render(
      new QueryClient(),
      [NAME, makeSelect({ id: "phase", isHidden: true, label: "Phase", slug: "phase" })],
      onStage,
    );

    assert.match(html, /Add a select field to group by/u);
  });
});

const seeded = () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(
    columnKey("lead"),
    columnPages([{ id: "acme", values: { "attr-name": "Acme", stage: "lead" } }]),
  );
  queryClient.setQueryData(columnKey("proposal"), columnPages([]));
  queryClient.setQueryData(columnKey(null), columnPages([]));

  return queryClient;
};

const readAtOnce = (queryClient: QueryClient) => {
  const defaulted = mock.method(queryClient, "defaultQueryOptions");

  return () =>
    defaulted.mock.calls.flatMap(({ arguments: [options] }) =>
      options.enabled === true ? [options.queryKey?.at(-1)] : [],
    );
};

describe("a column whose read is refused", () => {
  test("says why and lists none of the cards the cache still holds", () => {
    const queryClient = seeded();

    const forbidden = Object.assign(new Error("No access to Lead"), {
      code: "FORBIDDEN",
      defined: true,
    });

    queryClient
      .getQueryCache()
      .find({ queryKey: columnKey("lead") })
      ?.setState({ error: forbidden, status: "error" });
    const html = render(queryClient, [NAME, makeSelect()], onStage);
    assert.match(html, /No access to Lead/u);
    assert.match(html, /aria-label="Lead, not loaded"/u);
    assert.doesNotMatch(html, /Acme/u);
  });
});

describe("a column hidden for being empty", () => {
  test("is still read: nothing else would see a card land in it", () => {
    const queryClient = seeded();
    const read = readAtOnce(queryClient);

    const html = render(
      queryClient,
      [NAME, makeSelect()],
      boardOptions.parse({ groupBy: "stage", hideEmptyGroups: true }),
    );

    assert.match(html, /aria-label="Lead, 1 card"/u);
    assert.doesNotMatch(html, /aria-label="Proposal, /u);
    assert.deepEqual(new Set(read()), new Set(["proposal", null]));
  });

  test("isn't one the person hid: those columns stay unread", () => {
    const queryClient = seeded();
    const read = readAtOnce(queryClient);
    render(
      queryClient,
      [NAME, makeSelect()],
      boardOptions.parse({ groupBy: "stage", hiddenGroups: ["proposal", null] }),
    );
    assert.deepEqual(read(), []);
  });
});

describe("a new card", () => {
  test("isn't offered while the table asks for a field a card can't give, which the board names", () => {
    const amount = makeAttribute({ isNullable: false, label: "Amount", slug: "amount" });
    const asking = render(new QueryClient(), [makeSelect(), NAME, amount], onStage);
    assert.match(asking, /No new cards/u);
    assert.match(asking, /Amount/u);
    assert.doesNotMatch(asking, /New<\/button>/u);

    const free = render(new QueryClient(), [makeSelect(), NAME], onStage);
    assert.doesNotMatch(free, /No new cards/u);
    assert.match(free, /New<\/button>/u);
  });
});
