"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { useActionRunner } from "@/components/plugins/action-runner";
import { useObjectActions, usePluginCatalog } from "@/components/plugins/use-plugins";

/**
 * An object's plugin actions and the runner that starts them (`dialog` asks for an action's
 * input).
 */
export const usePluginRunner = (object: CrmObject) => {
  const { plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const { dialog, run } = useActionRunner(object);
  return { actions, dialog, plugins, run };
};
