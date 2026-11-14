"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { ImportRequest, ImportRun, SettledImportRun } from "./import-run";
import { runImport } from "./import-run";

/**
 * One run at a time: `start` answers null while one is going. `stop` drops a check at once, ends an
 * import after the batch it is writing, and clears a settled run.
 */
export const useImportRun = () => {
  const workspace = useWorkspaceSlug();
  const write = useMutation(orpc.records.import.mutationOptions({ meta: { errorToast: false } }));
  const check = useMutation(
    orpc.records.import.mutationOptions({ meta: { errorToast: false, writesNothing: true } }),
  );
  const [run, setRun] = useState<ImportRun>({ phase: "idle" });
  const going = useRef<AbortController | null>(null);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the run under way (its AbortController): leaving the page stops it, which only a cleanup sees
  useEffect(() => () => going.current?.abort(), []);

  const start = async (request: ImportRequest): Promise<SettledImportRun | null> => {
    if (going.current) {
      return null;
    }
    const controller = new AbortController();
    going.current = controller;
    const settled = await runImport(request, {
      call: (input) => (input.dryRun ? check : write).mutateAsync({ ...input, workspace }),
      onProgress: setRun,
      signal: controller.signal,
    }).finally(() => {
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
