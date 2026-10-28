"use client";

import { useCallback } from "react";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useActionRunner } from "@/components/plugins/action-runner";
import { useObjectActions, usePluginCatalog } from "@/components/plugins/use-plugins";

/**
 * An object's plugin actions and the runner that starts them (`dialog` asks for an action's
 * input), plus `runCell`: a plugin field type's cell action for one record ("compute this AI
 * field"), or null when the type has none.
 */
export const usePluginRunner = (object: CrmObject) => {
  const { fieldTypeInfo, plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const { dialog, run } = useActionRunner(object);
  const runCell = useCallback(
    (attribute: Attribute, recordId: string) => {
      const cellAction = fieldTypeInfo(attribute.type)?.cellAction;
      const [pluginId] = attribute.type.split("/");
      const action = actions.find(
        (candidate) => candidate.id === cellAction && candidate.pluginId === pluginId,
      );
      return action
        ? () => run(action, { attributeId: attribute.id, object: object.id, recordIds: [recordId] })
        : null;
    },
    [actions, fieldTypeInfo, object.id, run],
  );
  return { actions, dialog, fieldTypeInfo, plugins, run, runCell };
};
