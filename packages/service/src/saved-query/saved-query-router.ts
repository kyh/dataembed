import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { runSqlQuery } from "../sql/sql";
import { deleteSavedQuery, listSavedQueries, requireSavedQuery, saveQuery } from "./saved-queries";

const savedQueries = os.savedQueries.use(requireWorkspace);

export const savedQueryRouter = {
  delete: savedQueries.delete.handler(({ context, input }) =>
    deleteSavedQuery(context.workspace, input.query, "me"),
  ),
  deleteForEveryone: savedQueries.deleteForEveryone.handler(({ context, input }) =>
    deleteSavedQuery(context.workspace, input.query, "everyone"),
  ),
  list: savedQueries.list.handler(({ context }) => listSavedQueries(context.workspace)),
  run: savedQueries.run.handler(async ({ context, input, signal }) => {
    const query = await requireSavedQuery(context.workspace, input.query);
    await takeRateLimit(RATE_LIMITS.sqlQuery, context.workspace.userId);

    return await runSqlQuery(
      context.workspace,
      { dataSource: query.dataSource, limit: input.limit, sql: query.sql },
      signal,
    );
  }),
  save: savedQueries.save.handler(({ context, input }) =>
    saveQuery(context.workspace, input, "me"),
  ),
  saveForEveryone: savedQueries.saveForEveryone.handler(({ context, input }) =>
    saveQuery(context.workspace, input, "everyone"),
  ),
};
