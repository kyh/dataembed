import "./github-env.ts";

import { setTestEnv } from "./env.ts";

setTestEnv({ OPERATOR_EMAILS: "Operator@Example.com, second-operator@example.com" });
