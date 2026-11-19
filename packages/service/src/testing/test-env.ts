process.env.DATA_SOURCE_ALLOW_PRIVATE_HOSTS = "true";

process.env.BETTER_AUTH_SECRET ??= "dataembed-test-secret-not-for-production";

// WARNING: tests must never email anyone: turbo's globalEnv passes a developer's RESEND_API_KEY through.
Reflect.deleteProperty(process.env, "RESEND_API_KEY");
