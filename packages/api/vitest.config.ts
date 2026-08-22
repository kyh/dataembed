import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      // `auth.ts` pulls in the Drizzle client, which fails fast when
      // POSTGRES_URL is unset. The suites here never issue a query — the schema
      // comparison only reads `auth.options` — so a placeholder DSN is all that
      // is needed to let the module load. postgres-js connects lazily, so
      // nothing dials this address.
      POSTGRES_URL: "postgresql://vitest@127.0.0.1:5432/vitest",
    },
  },
});
