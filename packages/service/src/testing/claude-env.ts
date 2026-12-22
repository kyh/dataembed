import "./test-env.ts";

import { setEnv } from "./env.ts";

setEnv({ CLAUDE_CLIENT_ID: "claude-test-client", CLAUDE_CLIENT_SECRET: "claude-test-secret" });
