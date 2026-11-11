import type { Approval } from "@repo/contract/approval/approval-schema";
import { approvalRefInput, listApprovalsInput } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenter, Presenters, PresentView } from "./presenter";
import { presenter, toJson } from "./presenter";

/** By procedure name; passed in, since the presenters' index lists these too. */
export type ResultPresenterOf = (procedure: string) => Presenter["presentResult"];

const presentApproval = (
  approval: Approval,
  view: PresentView,
  resultPresenterOf: ResultPresenterOf,
): JsonValue => {
  switch (approval.status) {
    case "pending": {
      // Leaves out what the reader may decide: people decide, never a credential.
      const { decide: _decide, ...waiting } = approval;
      return toJson(waiting);
    }
    case "approved": {
      const { run } = approval;
      if (run.state !== "succeeded" || run.result === undefined) {
        return toJson(approval);
      }
      const result = resultPresenterOf(approval.procedure)?.(run.result, view) ?? run.result;
      return toJson({ ...approval, run: { ...run, result } });
    }
    case "rejected":
    case "expired": {
      return toJson(approval);
    }
    default: {
      throw approval satisfies never;
    }
  }
};

export const approvalPresenters = (resultPresenterOf: ResultPresenterOf) =>
  ({
    "approvals.get": presenter(approvalRefInput, async (input, { context, view }) => {
      const { approval } = await call(appRouter.approvals.get, input, { context });
      return { approval: presentApproval(approval, view, resultPresenterOf) };
    }),
    "approvals.list": presenter(listApprovalsInput, async (input, { context, view }) => {
      const { approvals } = await call(appRouter.approvals.list, input, { context });
      return {
        approvals: approvals.map((approval) => presentApproval(approval, view, resultPresenterOf)),
      };
    }),
  }) satisfies Presenters;
