/** TEST_POSTGRES_URL: our database with the schema pushed, and the default customer database. */
export const dbSuiteSkip =
  process.env.TEST_POSTGRES_URL !== undefined && process.env.TEST_POSTGRES_URL !== ""
    ? false
    : "TEST_POSTGRES_URL is unset";

const sampleUnset =
  process.env.SAMPLE_DATABASE_URL !== undefined && process.env.SAMPLE_DATABASE_URL !== ""
    ? false
    : "SAMPLE_DATABASE_URL is unset";

/** A database of their own: a build revokes what PUBLIC may do in it. */
export const sampleSuiteSkip = dbSuiteSkip === false ? sampleUnset : dbSuiteSkip;
