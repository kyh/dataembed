import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";
import { renderToString } from "react-dom/server";
import { createORPCClient, ORPCError } from "@orpc/client";
import type { ClientLink } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { InfiniteQueryObserver, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type { CallContext, ContractClient } from "@repo/contract";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { RecordPage, WrittenRecord } from "@repo/contract/record/record-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";

import { columnListOptions } from "../../../../plugins/kanban/src/board/use-board-column";
import type { ColumnListParams } from "../../../../plugins/kanban/src/board/use-board-column";
import { useMoveCard } from "../../../../plugins/kanban/src/board/use-move-card";
import { createQueryClient } from "./query-client";

const WON = { color: null, label: "won", value: "won" };
const COLUMNS = [{ color: null, label: "lead", value: "lead" }, WON];

const listInput = z.object({ group: z.object({ value: z.string() }) });
const updateInput = z.object({ recordId: z.string(), values: z.object({ stage: z.string() }) });

const ticks = async (left = 12): Promise<void> => {
  await settled();
  return left > 0 ? ticks(left - 1) : undefined;
};

const cardIn = (id: string, stage: string): RecordRow => ({
  cells: {},
  id,
  values: { amount: 1, name: id, stage },
});

/** The server, behind the oRPC client the app has: what it stores, and moves left to answer. */
const createServer = (stored: Record<string, string[]>) => {
  const answers = new Map<string, { fail: () => void; saved: () => void }>();

  const read = ({ group }: z.infer<typeof listInput>): RecordPage => {
    const ids = stored[group.value] ?? [];
    return {
      nextCursor: null,
      referenceLabels: {},
      rows: ids.map((id) => cardIn(id, group.value)),
      total: { count: ids.length, exact: true },
    };
  };

  const write = ({ recordId, values }: z.infer<typeof updateInput>) => {
    const answer = Promise.withResolvers<{ record: WrittenRecord }>();
    answers.set(recordId, {
      fail: () => answer.reject(new ORPCError("SERVICE_UNAVAILABLE")),
      saved: () => {
        for (const [value, ids] of Object.entries(stored)) {
          stored[value] =
            value === values.stage ? [...ids, recordId] : ids.filter((id) => id !== recordId);
        }
        answer.resolve({ record: { ...cardIn(recordId, values.stage), readBack: true } });
      },
    });
    return answer.promise;
  };

  const link: ClientLink<CallContext> = {
    call: (path, input) =>
      path.join(".") === "records.list"
        ? Promise.resolve(read(listInput.parse(input)))
        : write(updateInput.parse(input)),
  };

  return {
    answerOf: (recordId: string) => {
      const answer = answers.get(recordId);
      assert.ok(answer, `${recordId} was written`);
      return answer;
    },
    orpc: createTanstackQueryUtils(createORPCClient<ContractClient<CallContext>>(link)),
  };
};

/**
 * Boards of one object on the app's query client, each column under the key it really reads, so a
 * read of one board matches another's columns as in the browser. This sits in the app, not beside
 * `useMoveCard`: a plugin can import neither the query client nor oRPC's client.
 */
const openBoards = (orpc: ReturnType<typeof createServer>["orpc"]) => {
  const queryClient = createQueryClient("browser");

  const open = async (params: ColumnListParams) => {
    const loaded = COLUMNS.map((column) => ({
      column,
      key: columnListOptions(orpc, params, column).queryKey,
    }));
    const stops = COLUMNS.map((column) =>
      new InfiniteQueryObserver(queryClient, columnListOptions(orpc, params, column)).subscribe(
        () => null,
      ),
    );
    await ticks();

    const moves: ReturnType<typeof useMoveCard>[] = [];
    const Probe = () => {
      moves.push(
        useMoveCard({
          columns: loaded,
          compare: null,
          groupBy: params.groupBy,
          object: params.object,
          onMoved: () => null,
        }),
      );
      return null;
    };
    renderToString(
      <QueryClientProvider client={queryClient}>
        <PluginHostContext value={fakeHost({ orpc })}>
          <Probe />
        </PluginHostContext>
      </QueryClientProvider>,
    );
    const move = moves.at(-1);
    assert.ok(move);

    return {
      close: () => {
        for (const stop of stops) {
          stop();
        }
      },
      moveToWon: async (recordId: string) => {
        move(recordId, WON);
        await ticks();
      },
      /** The columns' cards, as the board shows them. */
      shown: () =>
        Object.fromEntries(
          loaded.map(({ column, key }) => [
            column.value,
            queryClient.getQueryData(key)?.pages.flatMap((page) => page.rows.map(({ id }) => id)),
          ]),
        ),
    };
  };

  return { done: () => queryClient.clear(), open };
};

const PLAIN: ColumnListParams = {
  attributeIds: ["name", "stage"],
  groupBy: { id: "stage" },
  object: { id: "deals" },
  query: { filter: { conditions: [], join: "and" }, search: "", sorts: [], timeZone: "UTC" },
};

const REFINED = {
  filtered: {
    ...PLAIN,
    query: {
      ...PLAIN.query,
      filter: {
        conditions: [{ attributeId: "amount", operator: "gt", value: "0" }],
        join: "and",
      },
    },
  },
  sorted: {
    ...PLAIN,
    attributeIds: [...PLAIN.attributeIds, "amount"],
    query: { ...PLAIN.query, sorts: [{ attributeId: "amount", direction: "asc" }] },
  },
  wider: { ...PLAIN, attributeIds: [...PLAIN.attributeIds, "amount"] },
} satisfies Record<string, ColumnListParams>;

describe("a plain board's failed move, with a refined board's move in flight", () => {
  for (const [refinement, params] of Object.entries(REFINED)) {
    test(`leaves the ${refinement} board's move showing, then shows what is stored`, async () => {
      const server = createServer({ lead: ["c1", "c2"], won: [] });
      const boards = openBoards(server.orpc);

      const plain = await boards.open(PLAIN);
      await plain.moveToWon("c1");
      plain.close();

      const refined = await boards.open(params);
      await refined.moveToWon("c2");

      server.answerOf("c1").fail();
      await ticks();
      assert.deepEqual(refined.shown(), { lead: ["c1"], won: ["c2"] });

      server.answerOf("c2").saved();
      await ticks();
      assert.deepEqual(refined.shown(), { lead: ["c1"], won: ["c2"] });

      refined.close();
      boards.done();
    });
  }
});
