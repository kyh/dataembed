import { deleteRecords } from "@repo/service/agent-tools/delete-records";

import { copilotTool } from "../lib/copilot-tool";

export default copilotTool(deleteRecords);
