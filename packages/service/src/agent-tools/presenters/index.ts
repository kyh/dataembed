/**
 * Every namespace's presenters (`./presenter`), and the presenter of any agent tool: its own, or
 * one that passes the procedure's result through whole.
 */
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import { ownInputOf, procedureAt } from "@repo/contract/agent-catalog";
import { call, getRouter, Procedure } from "@orpc/server";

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

/** The presenter of a procedure without one of its own: its result passes through whole. */
const passThrough = (path: ProcedurePath): Presenter => {
  const procedure = getRouter(appRouter, path);
  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${path.join(".")}.`);
  }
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

/** Whether the procedure at `path` has a presenter of its own, which may shape its result. */
export const hasOwnPresenter = (path: ProcedurePath) => PRESENTERS.has(path.join("."));

/**
 * The presenter of the procedure at `path` (`records.list`): its own, or one that passes its
 * result through (`passThrough`) with the procedure's input.
 */
export const presenterOf = (path: ProcedurePath): Presenter =>
  PRESENTERS.get(path.join(".")) ?? passThrough(path);
