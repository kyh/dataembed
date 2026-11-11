// `after(fn)` calls `fn` only once the response has closed, so work that must start with the request
// starts at once (`startBackground`) and `after()` gets a callback awaiting it: then what it later
// schedules with `after()` is still kept alive (`after(promise)` wouldn't do that).
import { after } from "next/server";

const guarded = (task: () => Promise<void>, label: string) => async () => {
  try {
    await task();
  } catch (error) {
    console.error(`[background] ${label} failed`, error);
  }
};

export const scheduleBackground = (task: () => Promise<void>, label: string) => {
  const run = guarded(task, label);
  try {
    after(run);
  } catch {
    // Outside a request scope `after` throws before scheduling anything: run it detached.
    void run();
  }
};

export const startBackground = (task: () => Promise<void>, label: string) => {
  const running = guarded(task, label)();
  try {
    after(() => running);
  } catch {
    // Outside a request scope it simply runs detached.
  }
};
