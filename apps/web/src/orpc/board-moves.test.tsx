import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";

import { createORPCClient, ORPCError } from "@orpc/client";
import type { ClientLink } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { ContractClient } from "@repo/contract";
import type { CrmRecord, RecordPage } from "@repo/contract/record/record-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { InfiniteQueryObserver, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { describe, test } from "vitest";
import { z } from "zod";

import { columnListOptions } from "../../../../plugins/kanban/src/board/use-board-column.ts";
import type { ColumnListParams } from "../../../../plugins/kanban/src/board/use-board-column.ts";
import { useMoveCard } from "../../../../plugins/kanban/src/board/use-move-card.ts";
import { createQueryClient } from "./query-client.ts";

const WON = { color: null, label: "won", value: "won" };
const COLUMNS = [{ color: null, label: "lead", value: "lead" }, WON];

const listInput = z.object({ group: z.object({ value: z.string() }) });

const updateInput = z.object({
  records: z.tuple([z.object({ recordId: z.string(), values: z.object({ stage: z.string() }) })]),
});

const ticks: (left?: number) => Promise<void> = async (left = 12) => {
  await settled();

  if (left > 0) {
    await ticks(left - 1);
  }
};

const cardIn = (id: string, stage: string) =>
  ({
    id,
    values: { amount: 1, name: id, stage },
  }) satisfies CrmRecord;

const createServer = (stored: Record<string, string[]>) => {
  const answers = new Map<string, { fail: () => void; saved: () => void }>();

  const read = ({ group }: z.infer<typeof listInput>) => {
    const ids = stored[group.value] ?? [];

    return {
      nextCursor: null,
      referenceLabels: {},
      records: ids.map((id) => cardIn(id, group.value)),
      total: { count: ids.length, kind: "exact" },
    } satisfies RecordPage;
  };

  const write = async ({ records: [{ recordId, values }] }: z.infer<typeof updateInput>) => {
    const answer = Promise.withResolvers<{ activityIds: string[]; records: CrmRecord[] }>();
    answers.set(recordId, {
      fail: () => {
        answer.reject(new ORPCError("SERVICE_UNAVAILABLE"));
      },
      saved: () => {
        for (const [value, ids] of Object.entries(stored)) {
          stored[value] =
            value === values.stage ? [...ids, recordId] : ids.filter((id) => id !== recordId);
        }

        answer.resolve({ activityIds: [], records: [cardIn(recordId, values.stage)] });
      },
    });

    return await answer.promise;
  };

  const link: ClientLink<object> = {
    call: async (path, input) =>
      path.join(".") === "records.list"
        ? await Promise.resolve(read(listInput.parse(input)))
        : await write(updateInput.parse(input)),
  };

  return {
    answerOf: (recordId: string) => {
      const answer = answers.get(recordId);
      assert.ok(answer, `${recordId} was written`);

      return answer;
    },
    orpc: createTanstackQueryUtils(createORPCClient<ContractClient>(link)),
  };
};

const openBoards = (orpc: ReturnType<typeof createServer>["orpc"]) => {
  const queryClient = createQueryClient("browser");

  const open = async (params: ColumnListParams) => {
    const loaded = COLUMNS.map((column) => ({
      column,
      key: columnListOptions(orpc, params, column).queryKey,
    }));

    const stops = COLUMNS.map((column) =>
      new InfiniteQueryObserver(queryClient, columnListOptions(orpc, params, column)).subscribe(
        () => {},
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
          object: { ...params.object, labelPlural: "Deals", labelSingular: "Deal" },
          onMoved: () => {},
        }),
      );

      return null;
    };

    renderToString(
      <QueryClientProvider client={queryClient}>
        <PluginHostContext value={fakeHost({ orpc, slug: params.workspace })}>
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
        void move(recordId, WON);
        await ticks();
      },
      shown: () =>
        Object.fromEntries(
          loaded.map(({ column, key }) => [
            column.value,
            queryClient
              .getQueryData(key)
              ?.pages.flatMap((page) => page.records.map(({ id }) => id)),
          ]),
        ),
    };
  };

  return {
    done: () => {
      queryClient.clear();
    },
    open,
  };
};

const PLAIN: ColumnListParams = {
  fieldIds: ["name", "stage"],
  groupBy: { id: "stage" },
  object: { id: "deals" },
  query: { filter: { conditions: [], join: "and" }, search: "", sorts: [], timeZone: "UTC" },
  workspace: "acme-k3x9q0",
};

const REFINED = {
  filtered: {
    ...PLAIN,
    query: {
      ...PLAIN.query,
      filter: {
        conditions: [{ field: "amount", operator: "gt", value: "0" }],
        join: "and",
      },
    },
  },
  sorted: {
    ...PLAIN,
    fieldIds: [...PLAIN.fieldIds, "amount"],
    query: { ...PLAIN.query, sorts: [{ field: "amount", direction: "asc" }] },
  },
  wider: { ...PLAIN, fieldIds: [...PLAIN.fieldIds, "amount"] },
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
