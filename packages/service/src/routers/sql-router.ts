import { runSqlQuery } from "../crm/sql";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { actingPersonId } from "../workspace/workspace-context";

const sql = os.sql.use(requireWorkspace);

export const sqlRouter = {
  query: sql.query.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.sqlQuery, actingPersonId(context.workspace));
    return await runSqlQuery(context.workspace, input);
  }),
};
