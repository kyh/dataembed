import { os, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { runSqlQuery } from "../sql/sql.ts";
import {
  deleteSavedQuery,
  listSavedQueries,
  requireSavedQuery,
  saveQuery,
} from "./saved-queries.ts";

const savedQueries = os.savedQueries.use(requireWorkspace);

export const savedQueryRouter = {
  delete: savedQueries.delete.handler(
    async ({ context, input }) => await deleteSavedQuery(context.workspace, input.query, "me"),
  ),
  deleteForEveryone: savedQueries.deleteForEveryone.handler(
    async ({ context, input }) =>
      await deleteSavedQuery(context.workspace, input.query, "everyone"),
  ),
  list: savedQueries.list.handler(async ({ context }) => await listSavedQueries(context.workspace)),
  run: savedQueries.run.handler(async ({ context, input, signal }) => {
    const query = await requireSavedQuery(context.workspace, input.query);
    await takeRateLimit(RATE_LIMITS.sqlQuery, { person: context.workspace.userId });

    return await runSqlQuery(
      context.workspace,
      { dataSource: query.dataSource, limit: input.limit, sql: query.sql },
      signal,
    );
  }),
  save: savedQueries.save.handler(
    async ({ context, input }) => await saveQuery(context.workspace, input, "me"),
  ),
  saveForEveryone: savedQueries.saveForEveryone.handler(
    async ({ context, input }) => await saveQuery(context.workspace, input, "everyone"),
  ),
};
