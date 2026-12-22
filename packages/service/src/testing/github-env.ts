import "./test-env.ts";

import { setTestEnv } from "./env.ts";

setTestEnv({
  GITHUB_CLIENT_ID: "github-test-client",
  GITHUB_CLIENT_SECRET: "github-test-secret",
});
