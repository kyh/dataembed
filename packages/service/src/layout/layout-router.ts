import { os, requireWorkspace } from "../orpc";
import { getLayout, saveLayoutForEveryone, updateLayout } from "./layouts";

const layouts = os.layouts.use(requireWorkspace);

export const layoutRouter = {
  get: layouts.get.handler(({ context, input }) => getLayout(context.workspace, input)),
  saveForEveryone: layouts.saveForEveryone.handler(({ context, input }) =>
    saveLayoutForEveryone(context.workspace, input),
  ),
  update: layouts.update.handler(({ context, input }) => updateLayout(context.workspace, input)),
};
