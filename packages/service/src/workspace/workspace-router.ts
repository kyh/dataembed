import {
  createOwnWorkspace,
  deleteWorkspace,
  leaveWorkspace,
  listWorkspaces,
  setWorkspaceName,
} from "../member/members";
import { describeWorkspace } from "./describe";
import { getWorkspaceSummary } from "./workspace";
import { os, requireSession, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";

const inWorkspace = os.workspaces.use(requireWorkspace);
const signedIn = os.workspaces.use(requireSession);

export const workspaceRouter = {
  create: signedIn.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.workspaceCreate, context.session.user.id);

    return await createOwnWorkspace(context.session.user, input.name);
  }),
  delete: inWorkspace.delete.handler(({ context, input }) =>
    deleteWorkspace(context.workspace, input.confirmName),
  ),
  describe: inWorkspace.describe.handler(({ context, input }) =>
    describeWorkspace(context.workspace, input),
  ),
  get: inWorkspace.get.handler(({ context }) => getWorkspaceSummary(context.workspace)),
  leave: inWorkspace.leave.handler(({ context }) => leaveWorkspace(context.workspace)),
  list: signedIn.list.handler(({ context }) => listWorkspaces(context.session.user.id)),
  setName: inWorkspace.setName.handler(({ context, input }) =>
    setWorkspaceName(context.workspace, input.name),
  ),
};
