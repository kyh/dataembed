// Sets GitHub's client credentials before `env.ts` parses `process.env`: import it first.
import "./test-env";

process.env.GITHUB_CLIENT_ID = "github-test-client";
process.env.GITHUB_CLIENT_SECRET = "github-test-secret";
