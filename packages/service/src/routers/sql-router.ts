import { runSqlQuery } from "../crm/sql";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";

const sql = os.sql.use(requireWorkspace);

export const sqlRouter = {
  query: sql.query.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.sqlQuery, context.workspace.userId);

    return await runSqlQuery(context.workspace, input);
  }),
};
