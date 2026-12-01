const testPostgresUrl = process.env.TEST_POSTGRES_URL;
const isUnset = testPostgresUrl === undefined || testPostgresUrl === "";

if (isUnset && process.env.CI !== undefined && process.env.CI !== "") {
  throw new Error("CI must run the database suites: set TEST_POSTGRES_URL.");
}

// WARNING: fixtures and better-auth write through the app's connection, so under test it must be the test database.
if (!isUnset && process.env.POSTGRES_URL !== testPostgresUrl) {
  throw new Error("POSTGRES_URL must equal TEST_POSTGRES_URL under test: run `pnpm test`.");
}

/**
 * `skip` for a suite that needs a real database. TEST_POSTGRES_URL is our database with the schema
 * pushed, and the default customer database. CI must set it, so there an unset one throws.
 */
export const dbSuiteSkip = isUnset ? "TEST_POSTGRES_URL is unset" : false;

const sampleUnset =
  process.env.SAMPLE_DATABASE_URL !== undefined && process.env.SAMPLE_DATABASE_URL !== ""
    ? false
    : "SAMPLE_DATABASE_URL is unset";

/** A database of their own: a build revokes what PUBLIC may do in it. */
export const sampleSuiteSkip = dbSuiteSkip === false ? sampleUnset : dbSuiteSkip;
