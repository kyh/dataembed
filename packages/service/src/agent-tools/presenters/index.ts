import { ownInputOf, procedureAt } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { call } from "@orpc/server";

import { procedureAtPath } from "../../feature-routers";
import { appRouter } from "../../root-router";
import { activityPresenters } from "./activity";
import { apiKeyPresenters } from "./api-keys";
import { approvalPresenters } from "./approvals";
import { jobPresenters } from "./jobs";
import { layoutPresenters } from "./layouts";
import { objectPresenters } from "./objects";
import { pluginPresenters } from "./plugins";
import type { Presenter } from "./presenter";
import { checked, jsonOf } from "./presenter";
import { recordPresenters } from "./records";
import { schemaPresenters } from "./schema";
import { sqlPresenters } from "./sql";
import { viewPresenters } from "./views";
import { workspacePresenters } from "./workspace";

const passThrough = (path: ProcedurePath): Presenter => {
  const procedure = procedureAtPath(appRouter, path);
  return checked(ownInputOf(procedureAt(path)), async (input, { context }) =>
    jsonOf(await call(procedure, input, { context })),
  );
};

const PRESENTERS: ReadonlyMap<string, Presenter> = new Map(
  Object.entries({
    ...activityPresenters,
    ...apiKeyPresenters,
    ...approvalPresenters,
    ...jobPresenters,
    ...layoutPresenters,
    ...objectPresenters,
    ...pluginPresenters,
    ...recordPresenters,
    ...schemaPresenters,
    ...sqlPresenters,
    ...viewPresenters,
    ...workspacePresenters,
  }),
);

export const hasOwnPresenter = (path: ProcedurePath) => PRESENTERS.has(procedureNameOf(path));

export const presenterOf = (path: ProcedurePath): Presenter =>
  PRESENTERS.get(procedureNameOf(path)) ?? passThrough(path);
