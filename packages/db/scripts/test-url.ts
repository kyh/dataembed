import { postgresUrl } from "../src/env.ts";

const url = postgresUrl();

if (url === undefined) {
  throw new Error("db:start wrote no POSTGRES_URL to .env.database.");
}

const testUrl = new URL(url);

testUrl.pathname = "/test";

process.stdout.write(`TEST_POSTGRES_URL='${testUrl.toString()}'\n`);
