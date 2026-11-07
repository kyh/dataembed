/**
 * Environment for the GitHub sign-in tests: the test environment plus client credentials, set
 * before `env.ts` parses `process.env`. Import it first in the test file.
 */
import "./test-env";

process.env.GITHUB_CLIENT_ID = "github-test-client";
process.env.GITHUB_CLIENT_SECRET = "github-test-secret";
