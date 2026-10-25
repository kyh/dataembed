/**
 * Work that outlives the request that started it (run steps, plugin event handlers). Inside a
 * Next.js request it goes to `after()`, which keeps the serverless function alive until the work
 * settles; anywhere else (scripts, tests, a timer) it runs detached. Either way a failure is
 * logged, never thrown at the caller.
 */
import { after } from "next/server";

/** Schedules `task` to run after the current response; `label` names it in error logs. */
export const scheduleBackground = (task: () => Promise<void>, label: string) => {
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      console.error(`[background] ${label} failed`, error);
    }
  };
  try {
    after(guarded);
  } catch {
    // Outside a request scope `after` throws before scheduling anything: run it detached.
    void guarded();
  }
};
