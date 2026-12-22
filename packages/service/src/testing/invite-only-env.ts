import "./github-env.ts";

import { setEnv } from "./env.ts";

setEnv({ OPERATOR_EMAILS: "Operator@Example.com, second-operator@example.com" });
