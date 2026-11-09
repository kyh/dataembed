/**
 * The approvals tools' presenters: what an approved call answered, as its own tool presents it
 * (a new key's note, an invitation's link), and none of what only people deciding read.
 */
import { createdApiKeySchema } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { approvalRefInput, listApprovalsInput } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { sentInvitationSchema } from "@repo/contract/workspace/workspace-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import { presentCreatedKey } from "./api-keys";
import type { Presenters, PresentView } from "./presenter";
import { presenter, toJson } from "./presenter";
import { presentSentInvitation } from "./workspace";

/**
 * How the tools that shape their answer present one an approval stored, by procedure: parsed back
 * to the procedure's output first. The others' answers pass through as their tools' do.
 */
const RESULT_PRESENTERS = new Map<
  string,
  (result: JsonValue, view: PresentView) => JsonValue | undefined
>([
  [
    "apiKeys.create",
    (result) => {
      const parsed = createdApiKeySchema.safeParse(result);
      return parsed.success ? presentCreatedKey(parsed.data) : undefined;
    },
  ],
  [
    "workspace.invite",
    (result, view) => {
      const parsed = sentInvitationSchema.safeParse(result);
      return parsed.success ? presentSentInvitation(parsed.data, view) : undefined;
    },
  ],
]);

/** Whether an approval of `procedure` presents what it answered as that procedure's tool does. */
export const presentsApprovedResult = (procedure: string) => RESULT_PRESENTERS.has(procedure);

/**
 * An approval as agents read it: what the change answered as its tool presents it, without
 * whether the reader may approve or reject it (people decide, never a credential).
 */
const presentApproval = (
  { canApprove: _approve, canReject: _reject, result, ...approval }: Approval,
  view: PresentView,
): JsonValue => {
  const presented =
    result === null ? null : (RESULT_PRESENTERS.get(approval.procedure)?.(result, view) ?? result);
  return toJson({ ...approval, result: presented });
};

export const approvalPresenters = {
  "approvals.get": presenter(approvalRefInput, async (input, { context, view }) => {
    const { approval } = await call(appRouter.approvals.get, input, { context });
    return { approval: presentApproval(approval, view) };
  }),
  "approvals.list": presenter(listApprovalsInput, async (input, { context, view }) => {
    const { approvals } = await call(appRouter.approvals.list, input, { context });
    return { approvals: approvals.map((approval) => presentApproval(approval, view)) };
  }),
} satisfies Presenters;
