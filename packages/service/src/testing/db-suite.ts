import { postgresUrl, runsInCi, testPostgresUrl } from "./env.ts";

const testUrl = testPostgresUrl();
const isUnset = testUrl === undefined;

if (isUnset && runsInCi()) {
  throw new Error("CI must run the database suites: set TEST_POSTGRES_URL.");
}

// WARNING: fixtures and better-auth write through the app's connection, so under test it must be the test database.
if (!isUnset && postgresUrl() !== testUrl) {
  throw new Error("POSTGRES_URL must equal TEST_POSTGRES_URL under test: run `pnpm test`.");
}

/**
 * `skip` for a suite that needs a real database. TEST_POSTGRES_URL is our database with the schema
 * pushed, and the default customer database. CI must set it, so there an unset one throws.
 */
export const dbSuiteSkip = isUnset ? "TEST_POSTGRES_URL is unset" : false;
