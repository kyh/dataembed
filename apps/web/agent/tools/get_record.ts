import { getRecord } from "@repo/service/agent-tools/get-record";

import { copilotTool } from "../lib/copilot-tool";

export default copilotTool(getRecord);
