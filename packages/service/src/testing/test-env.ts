import { setEnv, setEnvDefault, unsetEnv } from "./env.ts";

setEnv({ DATA_SOURCE_ALLOW_PRIVATE_HOSTS: "true" });

setEnvDefault("BETTER_AUTH_SECRET", "dataembed-test-secret-not-for-production");

// WARNING: tests must never email anyone: turbo's globalEnv passes a developer's RESEND_API_KEY through.
unsetEnv("RESEND_API_KEY");
