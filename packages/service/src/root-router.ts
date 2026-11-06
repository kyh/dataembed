import { os } from "./orpc";
import { agentRouter } from "./routers/agent-router";
import { aiRouter } from "./routers/ai-router";
import { apiKeysRouter } from "./routers/api-keys-router";
import { attributesRouter } from "./routers/attributes-router";
import { connectedAppsRouter } from "./routers/connected-apps-router";
import { dataSourcesRouter } from "./routers/data-sources-router";
import { layoutsRouter } from "./routers/layouts-router";
import { objectsRouter } from "./routers/objects-router";
import { pluginsRouter } from "./routers/plugins-router";
import { recordsRouter } from "./routers/records-router";
import { runsRouter } from "./routers/runs-router";
import { viewsRouter } from "./routers/views-router";
import { workspaceRouter } from "./routers/workspace-router";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({
  agent: agentRouter,
  ai: aiRouter,
  apiKeys: apiKeysRouter,
  attributes: attributesRouter,
  connectedApps: connectedAppsRouter,
  dataSources: dataSourcesRouter,
  layouts: layoutsRouter,
  objects: objectsRouter,
  plugins: pluginsRouter,
  records: recordsRouter,
  runs: runsRouter,
  views: viewsRouter,
  workspace: workspaceRouter,
});
