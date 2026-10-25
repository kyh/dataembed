import { getRun } from "@repo/service/agent-tools/get-run";

import { copilotTool } from "../lib/copilot-tool";

export default copilotTool(getRun);
