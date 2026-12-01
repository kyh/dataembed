import { after } from "next/server.js";

const guarded = (task: () => Promise<void>, label: string) => async () => {
  try {
    await task();
  } catch (error) {
    console.error(`[background] ${label} failed`, error);
  }
};

const scheduledAfterResponse = (run: () => Promise<void>) => {
  try {
    after(run);

    return true;
  } catch {
    return false;
  }
};

export const scheduleBackground = (task: () => Promise<void>, label: string) => {
  const run = guarded(task, label);

  if (!scheduledAfterResponse(run)) {
    void run();
  }
};

export const startBackground = (task: () => Promise<void>, label: string) => {
  const running = guarded(task, label)();
  scheduledAfterResponse(async () => {
    await running;
  });
};
