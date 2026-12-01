import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import type { ImportRecordsInput } from "@repo/contract/record/import-schema";
import { MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";
import { MutationObserver, QueryObserver } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";

import { importMutationOptions } from "./use-import-run.ts";

const workspace = "acme-k3x9q0";

test("an import of three batches reads the grid again once, as it settles", async () => {
  const queryClient = createQueryClient();
  let gridReads = 0;

  new QueryObserver(queryClient, {
    queryFn: () => {
      gridReads += 1;

      return {};
    },
    queryKey: orpc.records.list.queryKey({ input: { object: "companies", workspace } }),
  }).subscribe(() => {});
  await settle();

  const batches: ImportRecordsInput[] = [];

  const settled = await new MutationObserver(
    queryClient,
    importMutationOptions({
      call: async (input) => {
        batches.push(input);

        return await Promise.resolve({
          activityIds: [],
          dryRun: false,
          inserted: input.rows.length,
          skipped: 0,
          updated: 0,
        });
      },
      onProgress: () => {},
    }),
  ).mutate({
    request: {
      mode: "import",
      object: "companies",
      options: { onConflict: "skip" },
      rows: Array.from({ length: MAX_IMPORT_ROWS * 2 + 1 }, (_, index) => ({
        index,
        values: { name: `Row ${index}` },
      })),
    },
    signal: new AbortController().signal,
  });

  assert.equal(settled.phase, "imported");
  assert.equal(batches.length, 3);
  assert.equal(gridReads, 2, "its first load, then once after the last batch");
});
