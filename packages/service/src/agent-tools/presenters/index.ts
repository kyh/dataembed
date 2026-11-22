import { ownInputOf, procedureAt } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { call } from "@orpc/server";

import { procedureAtPath } from "../../feature-routers";
import { appRouter } from "../../root-router";
import { actionPresenters } from "./actions";
import { activityPresenters } from "./activity";
import { approvalPresenters } from "./approvals";
import { jobPresenters } from "./jobs";
import { layoutPresenters } from "./layouts";
import { objectPresenters } from "./objects";
import type { Presenter } from "./presenter";
import { checked } from "./presenter";
import { recordPresenters } from "./records";
import { sqlPresenters } from "./sql";
import { viewPresenters } from "./views";

const passThrough = (path: ProcedurePath) => {
  const procedure = procedureAtPath(appRouter, path);

  return checked(
    ownInputOf(procedureAt(path)),
    async (input, { context }) =>
      JSON.stringify(await call(procedure, input, { context })) ?? "null",
  ) satisfies Presenter;
};

const PRESENTERS: ReadonlyMap<string, Presenter> = new Map(
  Object.entries({
    ...actionPresenters,
    ...activityPresenters,
    ...approvalPresenters,
    ...jobPresenters,
    ...layoutPresenters,
    ...objectPresenters,
    ...recordPresenters,
    ...sqlPresenters,
    ...viewPresenters,
  }),
);

export const hasOwnPresenter = (path: ProcedurePath) => PRESENTERS.has(procedureNameOf(path));

export const presenterOf = (path: ProcedurePath) =>
  PRESENTERS.get(procedureNameOf(path)) ?? passThrough(path);
