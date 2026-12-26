import { allowVisitors, os, requireWorkspace } from "../orpc.ts";
import { getLayout, saveLayoutForEveryone, updateLayout } from "./layouts.ts";

const layouts = os.layouts.use(requireWorkspace);
const opened = os.layouts.use(allowVisitors);

export const layoutRouter = {
  get: opened.get.handler(async ({ context, input }) => await getLayout(context.workspace, input)),
  saveForEveryone: layouts.saveForEveryone.handler(
    async ({ context, input }) => await saveLayoutForEveryone(context.workspace, input),
  ),
  update: layouts.update.handler(
    async ({ context, input }) => await updateLayout(context.workspace, input),
  ),
};
