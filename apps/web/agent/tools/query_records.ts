import { queryRecords } from "@repo/service/agent-tools/query-records";

import { copilotTool } from "../lib/copilot-tool";

export default copilotTool(queryRecords);
