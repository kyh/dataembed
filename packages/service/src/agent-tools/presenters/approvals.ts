import { call } from "@orpc/server";
import type { Approval } from "@repo/contract/approval/approval-schema";
import {
  approvalRefInput,
  hasRun,
  listApprovalsInput,
} from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router.ts";
import { LIST_TEXT_LIMIT, shortenedValue } from "../compact.ts";
import type { Presenters } from "./presenter.ts";
import { presenter, toJson } from "./presenter.ts";

const withoutDecide = (approval: Approval) => {
  if (approval.status === "pending") {
    const { decide: _decide, ...waiting } = approval;

    return waiting;
  }

  return approval;
};

/** An approval as approvals_list shows it: a long input or answer shortened, named in `truncated`. */
export const listedApproval = (approval: Approval) => {
  const truncated: JsonObject = {};

  const shorten = (key: string, value: JsonValue) => {
    const short = shortenedValue(value, LIST_TEXT_LIMIT);

    if (short.cutFrom !== null) {
      truncated[key] = short.cutFrom;
    }

    return short.value;
  };

  const input = shorten("input", approval.input);

  const listed: Approval =
    hasRun(approval) && approval.run.state === "succeeded" && approval.run.result !== undefined
      ? {
          ...approval,
          input,
          run: { ...approval.run, result: shorten("run.result", approval.run.result) },
        }
      : { ...approval, input };

  const presented = withoutDecide(listed);

  return toJson(Object.keys(truncated).length > 0 ? { ...presented, truncated } : presented);
};

export const approvalPresenters = {
  "approvals.get": presenter(approvalRefInput, async (input, { context }) => {
    const { approval } = await call(appRouter.approvals.get, input, { context });

    return { approval: toJson(withoutDecide(approval)) };
  }),
  "approvals.list": presenter(listApprovalsInput, async (input, { context }) => {
    const { approvals } = await call(appRouter.approvals.list, input, { context });

    return { approvals: approvals.map(listedApproval) };
  }),
} satisfies Presenters;
