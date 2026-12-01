import { os, requireWorkspace } from "../orpc.ts";
import { listConnectedApps, revokeConnectedApp } from "./connected-apps.ts";

const inWorkspace = os.connectedApps.use(requireWorkspace);

export const connectedAppRouter = {
  list: inWorkspace.list.handler(async ({ context }) => await listConnectedApps(context.workspace)),
  revoke: inWorkspace.revoke.handler(
    async ({ context, input }) => await revokeConnectedApp(context.workspace, input.app),
  ),
};
