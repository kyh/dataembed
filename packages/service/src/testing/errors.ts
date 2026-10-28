/**
 * Test-only: telling the errors a call fails with apart. Not imported by application code.
 */

/**
 * Matches an error with this `code` (an `ORPCError`'s, a `DataSourceError`'s), and its message
 * when `message` is given: matching it, or exactly that text. For `assert.rejects` and outcomes.
 */
export const hasCode = (code: string, message?: RegExp | string) => (error: Error) =>
  "code" in error &&
  error.code === code &&
  (message === undefined ||
    (message instanceof RegExp ? message.test(error.message) : error.message === message));
