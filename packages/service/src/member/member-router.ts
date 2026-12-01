import { os, requireWorkspace } from "../orpc.ts";
import { listMembers, removeMember, setMemberRole } from "./members.ts";

const inWorkspace = os.members.use(requireWorkspace);

export const memberRouter = {
  list: inWorkspace.list.handler(async ({ context }) => await listMembers(context.workspace)),
  remove: inWorkspace.remove.handler(
    async ({ context, input }) => await removeMember(context.workspace, input.email),
  ),
  setRole: inWorkspace.setRole.handler(
    async ({ context, input }) => await setMemberRole(context.workspace, input),
  ),
};
