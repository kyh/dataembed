import { deploymentOneShotRuntime } from "../ai/one-shot.ts";
import { os, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { assistSql } from "./sql-assist.ts";
import { runSqlExecute, runSqlExplain, runSqlQuery } from "./sql.ts";

const sql = os.sql.use(requireWorkspace);

export const sqlRouter = {
  assist: sql.assist.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.aiAssist, { person: context.workspace.userId });

    return await assistSql(await deploymentOneShotRuntime(), context.workspace, input, signal);
  }),
  execute: sql.execute.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.sqlQuery, { person: context.workspace.userId });

    return await runSqlExecute(context.workspace, input, signal);
  }),
  explain: sql.explain.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.sqlQuery, { person: context.workspace.userId });

    return await runSqlExplain(context.workspace, input, signal);
  }),
  query: sql.query.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.sqlQuery, { person: context.workspace.userId });

    return await runSqlQuery(context.workspace, input, signal);
  }),
};
