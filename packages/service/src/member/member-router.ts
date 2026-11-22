import { listMembers, removeMember, setMemberRole } from "../workspace/team";
import { os, requireWorkspace } from "../orpc";

const inWorkspace = os.members.use(requireWorkspace);

export const memberRouter = {
  list: inWorkspace.list.handler(({ context }) => listMembers(context.workspace)),
  remove: inWorkspace.remove.handler(({ context, input }) =>
    removeMember(context.workspace, input.email),
  ),
  setRole: inWorkspace.setRole.handler(({ context, input }) =>
    setMemberRole(context.workspace, input),
  ),
};
