/**
 * `skip` option for suites that need a real Postgres: TEST_POSTGRES_URL, our database with the
 * schema pushed (the customer database of connected-source suites defaults to it too).
 */
export const dbSuiteSkip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";
