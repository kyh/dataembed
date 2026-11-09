/**
 * Environment for the in-memory agent's tests: the test environment with `AGENT_PLATFORM_FAKE`
 * set, before `env.ts` parses `process.env`. Import it first in the test file.
 */
import "./test-env";

process.env.AGENT_PLATFORM_FAKE = "true";
