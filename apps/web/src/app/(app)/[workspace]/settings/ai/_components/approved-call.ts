import type { AgentCall } from "@repo/contract/agent-catalog";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import type { QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";

import { applyAgentCalls } from "#/orpc/agent-calls.ts";

/**
 * A deleted workspace is gone for the approver too. An approved leave took out whoever asked, not
 * the approver, whose page only refreshes.
 */
export const applyApprovedCall = async (
  queryClient: QueryClient,
  call: AgentCall,
  router: Pick<ReturnType<typeof useRouter>, "refresh" | "replace">,
) => {
  await applyAgentCalls(queryClient, [call], () => {
    if (procedureNameOf(call.path) === "workspaces.delete") {
      router.replace(APP_ENTRY_PATH);
    } else {
      router.refresh();
    }
  });
};
