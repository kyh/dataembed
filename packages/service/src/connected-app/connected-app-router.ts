import { os, requireWorkspace } from "../orpc";
import { listConnectedApps, revokeConnectedApp } from "./connected-apps";

const inWorkspace = os.connectedApps.use(requireWorkspace);

export const connectedAppRouter = {
  list: inWorkspace.list.handler(({ context }) => listConnectedApps(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeConnectedApp(context.workspace, input.app),
  ),
};
