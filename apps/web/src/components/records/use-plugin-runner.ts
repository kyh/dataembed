"use client";

import { useCallback } from "react";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useActionRunner } from "@/components/plugins/action-runner";
import { useObjectActions, usePluginCatalog } from "@/components/plugins/use-plugins";
import { appRegistry } from "@/plugins/registry";

import { useObjectRuns } from "./use-object-runs";

/**
 * An object's plugin actions and the runner that starts them (`dialog` asks for an action's
 * input), plus `runCell`: a field type's cell action for one record ("compute this AI field"), or
 * null when the type has none (or its plugin offers it nowhere here), and `runs`, what the actions
 * have running on the object, whose values reach the page as they land.
 */
export const usePluginRunner = (object: CrmObject) => {
  const { plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const { dialog, run } = useActionRunner(object);
  const runs = useObjectRuns(object.id);
  const runCell = useCallback(
    (attribute: Attribute, recordId: string) => {
      const fieldType = appRegistry.fieldType(attribute.type);
      const action = actions.find(
        (candidate) =>
          candidate.id === fieldType?.declaration.cellAction &&
          candidate.pluginId === fieldType.pluginId,
      );
      return action
        ? () => run(action, { attributeId: attribute.id, object: object.id, recordIds: [recordId] })
        : null;
    },
    [actions, object.id, run],
  );
  return { actions, dialog, plugins, run, runCell, runs };
};
