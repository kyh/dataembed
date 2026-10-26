/**
 * Environment for the auth rate-limit tests: the test environment plus a trusted proxy range
 * (`10.0.0.0/8`), set before `env.ts` parses `process.env`. Import it first in the test file.
 */
import "./test-env";

process.env.AUTH_TRUSTED_PROXIES = "10.0.0.0/8";
