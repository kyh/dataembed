// Sets a trusted proxy range before `env.ts` parses `process.env`: import it first.
import "./test-env";

process.env.AUTH_TRUSTED_PROXIES = "10.0.0.0/8";
