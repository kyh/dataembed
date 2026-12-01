const url = process.env.POSTGRES_URL;

if (url === undefined || url === "") {
  throw new Error("db:start wrote no POSTGRES_URL to .env.database.");
}

const testUrl = new URL(url);

testUrl.pathname = "/test";

process.stdout.write(`TEST_POSTGRES_URL='${testUrl.toString()}'\n`);
