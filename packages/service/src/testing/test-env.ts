// Import it first in the test file: `env.ts` parses `process.env` once. The test databases are on
// localhost, and the secret box derives its key from BETTER_AUTH_SECRET.
process.env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS = "true";
process.env.BETTER_AUTH_SECRET ??= "dataembed-test-secret-not-for-production";
// turbo's globalEnv passes a developer's key through, and tests must never email anyone: without it
// every email is logged.
Reflect.deleteProperty(process.env, "RESEND_API_KEY");
