"use client";

import { mutationOptions, useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type { ImportIo, ImportRequest, ImportRun, SettledImportRun } from "./import-run.ts";
import { runImport } from "./import-run.ts";

/**
 * A whole import as one `records.import` mutation, so the reads it changes are read again once, as
 * it settles, rather than after every batch.
 */
export const importMutationOptions = ({ call, onProgress }: Omit<ImportIo, "signal">) =>
  mutationOptions<SettledImportRun, Error, { request: ImportRequest; signal: AbortSignal }>({
    meta: { errorToast: false },
    mutationFn: async ({ request, signal }) =>
      await runImport(request, { call, onProgress, signal }),
    mutationKey: orpc.records.import.mutationKey(),
  });

/**
 * One run at a time: `start` answers null while one is going. `stop` drops a check at once, ends an
 * import after the batch it is writing, and clears a settled run.
 */
export const useImportRun = () => {
  const workspace = useWorkspaceSlug();
  const [run, setRun] = useState<ImportRun>({ phase: "idle" });

  const check = useMutation(
    orpc.records.import.mutationOptions({ meta: { errorToast: false, writesNothing: true } }),
  );

  const write = useMutation(
    importMutationOptions({
      call: async (input) => await orpc.records.import.call({ ...input, workspace }),
      onProgress: setRun,
    }),
  );

  const going = useRef<AbortController | null>(null);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the run under way (its AbortController): leaving the page stops it, which only a cleanup sees
  useEffect(() => () => going.current?.abort(), []);

  const start = async (request: ImportRequest) => {
    if (going.current) {
      return null;
    }

    const controller = new AbortController();
    going.current = controller;

    const settled = await (
      request.mode === "check"
        ? runImport(request, {
            call: async (input) => await check.mutateAsync({ ...input, workspace }),
            onProgress: setRun,
            signal: controller.signal,
          })
        : write.mutateAsync({ request, signal: controller.signal })
    ).finally(() => {
      going.current = null;
    });

    setRun(settled);

    return settled;
  };

  const stop = () => {
    if (going.current) {
      going.current.abort();
    } else {
      setRun({ phase: "idle" });
    }
  };

  return { run, start, stop };
};
