import "./test-env.ts";

import { setEnv } from "./env.ts";

setEnv({ GITHUB_CLIENT_ID: "github-test-client", GITHUB_CLIENT_SECRET: "github-test-secret" });
