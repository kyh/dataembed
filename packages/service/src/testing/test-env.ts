/**
 * Environment for data-source integration tests. Import it first in the test file: `env.ts`
 * parses `process.env` once, when it is first imported.
 * - `DATA_SOURCE_ALLOW_PRIVATE_HOSTS`: the test databases are on localhost.
 * - `BETTER_AUTH_SECRET`: the secret box derives its key from it to seal passwords (local runs
 *   may not set it; CI sets a placeholder).
 */
process.env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS = "true";
process.env.BETTER_AUTH_SECRET ??= "dataembed-test-secret-not-for-production";
