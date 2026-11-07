import type { Run } from "@repo/contract/plugin/plugin-schema";

export const isActive = (run: Run) => run.status === "queued" || run.status === "running";

/** A signature that changes whenever any run moves, so records refetch as work lands. */
const progressSignature = (runs: readonly Run[]) =>
  runs.map((run) => `${run.id}:${run.status}:${run.progress.done}`).join("|");

interface RunWatcherOptions {
  /** Says how a run seen running here ended. */
  announce: (run: Run) => void;
  /** Reads what the runs changed again. */
  refresh: () => void;
}

/**
 * Follows an object's runs from poll to poll: each step of progress refreshes the records, so new
 * values appear as they land, and a run seen running says how it ended. The first look only takes
 * note: runs that ended before the page opened stay quiet.
 */
export const createRunWatcher = ({ announce, refresh }: RunWatcherOptions) => {
  let previous: string | null = null;
  const watched = new Set<string>();
  return (runs: readonly Run[]) => {
    const signature = progressSignature(runs);
    if (previous !== null && previous !== signature) {
      refresh();
    }
    previous = signature;
    for (const run of runs) {
      if (isActive(run)) {
        watched.add(run.id);
      } else if (watched.delete(run.id)) {
        announce(run);
      }
    }
  };
};
