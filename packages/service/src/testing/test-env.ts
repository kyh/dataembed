import { clearTestEnv, defaultTestEnv, setTestEnv } from "./env.ts";

setTestEnv({ DATA_SOURCE_ALLOW_PRIVATE_HOSTS: "true" });

defaultTestEnv("BETTER_AUTH_SECRET", "dataembed-test-secret-not-for-production");

// WARNING: tests must never email anyone: turbo's globalEnv passes a developer's RESEND_API_KEY through.
clearTestEnv("RESEND_API_KEY");
