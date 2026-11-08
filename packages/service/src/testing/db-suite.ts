/**
 * `skip` option for suites that need a real Postgres: TEST_POSTGRES_URL, our database with the
 * schema pushed (the customer database of connected-source suites defaults to it too).
 */
export const dbSuiteSkip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

/**
 * `skip` option for suites that build samples: a sample server too (SAMPLE_DATABASE_URL, a
 * database of their own: a build revokes what PUBLIC may do in it).
 */
export const sampleSuiteSkip =
  dbSuiteSkip || (process.env.SAMPLE_DATABASE_URL ? false : "SAMPLE_DATABASE_URL is unset");
