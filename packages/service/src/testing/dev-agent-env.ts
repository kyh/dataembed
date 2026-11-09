// Sets AGENT_PLATFORM_FAKE before `env.ts` parses `process.env`: import it first in the test file.
import "./test-env";

process.env.AGENT_PLATFORM_FAKE = "true";
