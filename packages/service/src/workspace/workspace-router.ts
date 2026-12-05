import { leaveWorkspace } from "../member/members.ts";
import { os, requireSession, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { describeWorkspace } from "./describe.ts";
import {
  createOwnWorkspace,
  deleteWorkspace,
  getWorkspaceSummary,
  listWorkspaces,
  setWorkspaceName,
} from "./workspaces.ts";

const inWorkspace = os.workspaces.use(requireWorkspace);
const signedIn = os.workspaces.use(requireSession);

export const workspaceRouter = {
  create: signedIn.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.workspaceCreate, { person: context.session.user.id });

    return await createOwnWorkspace(context.session.user, input.name);
  }),
  delete: inWorkspace.delete.handler(
    async ({ context, input }) => await deleteWorkspace(context.workspace, input.confirmName),
  ),
  describe: inWorkspace.describe.handler(
    async ({ context, input }) => await describeWorkspace(context.workspace, input),
  ),
  get: inWorkspace.get.handler(async ({ context }) => await getWorkspaceSummary(context.workspace)),
  leave: inWorkspace.leave.handler(async ({ context }) => await leaveWorkspace(context.workspace)),
  list: signedIn.list.handler(async ({ context }) => await listWorkspaces(context.session.user.id)),
  setName: inWorkspace.setName.handler(
    async ({ context, input }) => await setWorkspaceName(context.workspace, input.name),
  ),
};
