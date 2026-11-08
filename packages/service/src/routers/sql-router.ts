/** Read-only SQL against a data source. */
import { runSqlQuery } from "../crm/sql";
import { os, requireWorkspace } from "../orpc";

const sql = os.sql.use(requireWorkspace);

export const sqlRouter = {
  query: sql.query.handler(({ context, input }) => runSqlQuery(context.workspace, input)),
};
