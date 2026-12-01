import { call } from "@orpc/server";
import { ownInputOf, procedureAt } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";

import { procedureAtPath } from "../../feature-routers.ts";
import { appRouter } from "../../root-router.ts";
import { actionPresenters } from "./actions.ts";
import { activityPresenters } from "./activity.ts";
import { approvalPresenters } from "./approvals.ts";
import { jobPresenters } from "./jobs.ts";
import { layoutPresenters } from "./layouts.ts";
import { objectPresenters } from "./objects.ts";
import type { Presenter } from "./presenter.ts";
import { checked } from "./presenter.ts";
import { recordPresenters } from "./records.ts";
import { sqlPresenters } from "./sql.ts";
import { viewPresenters } from "./views.ts";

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
