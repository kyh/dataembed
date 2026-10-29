/**
 * Work that outlives the request that started it (run steps, plugin event handlers). Inside a
 * Next.js request it goes through `after()`, which keeps the serverless function alive until the
 * work settles; anywhere else (scripts, tests, a timer) it runs detached. Either way a failure is
 * logged, never thrown at the caller.
 *
 * `after(fn)` calls `fn` only once the response has closed, so work the request itself may wait
 * on (a stale run its maintenance tick re-kicks while it polls the run) starts at once instead
 * (`startBackground`), and `after()` gets a callback awaiting it: the response's callbacks then
 * don't finish before it, so what it schedules with `after()` later is still kept alive
 * (`after(promise)` wouldn't do that).
 */
import { after } from "next/server";

const guarded = (task: () => Promise<void>, label: string) => async () => {
  try {
    await task();
  } catch (error) {
    console.error(`[background] ${label} failed`, error);
  }
};

/** Schedules `task` to run after the current response; `label` names it in error logs. */
export const scheduleBackground = (task: () => Promise<void>, label: string) => {
  const run = guarded(task, label);
  try {
    after(run);
  } catch {
    // Outside a request scope `after` throws before scheduling anything: run it detached.
    void run();
  }
};

/** Starts `task` now, kept alive past the response like `scheduleBackground`'s. */
export const startBackground = (task: () => Promise<void>, label: string) => {
  const running = guarded(task, label)();
  try {
    after(() => running);
  } catch {
    // Outside a request scope it simply runs detached.
  }
};
