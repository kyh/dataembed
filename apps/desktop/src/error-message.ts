// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a caught error is whatever was thrown
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
