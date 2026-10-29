import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

import { AI_ATTRIBUTE_TYPE } from "../config";
import type { FillScope } from "./compute-cell";

export const AI_NOT_CONFIGURED = `AI is not configured for this workspace. Choose a model in ${AI_SETTINGS_LOCATION}, then run the cells again.`;

type ScopeResult = { error: string; ok: false } | { ok: true; scope: FillScope };

/**
 * Everything needed to fill cells of `objectId`: its attributes and the workspace model. An
 * error (never a throw) when the object is gone or AI isn't configured, so callers can answer
 * with a message or fail their run.
 */
export const resolveFillScope = async (
  ctx: PluginContext,
  objectId: string,
): Promise<ScopeResult> => {
  const [schema, model, modelId] = await Promise.all([
    ctx.objects.get(objectId),
    ctx.ai.model(),
    ctx.ai.modelId(),
  ]);
  if (!schema) {
    return { error: "The object no longer exists.", ok: false };
  }
  if (!model) {
    return { error: AI_NOT_CONFIGURED, ok: false };
  }
  return {
    ok: true,
    scope: { attributes: schema.attributes, ctx, model, modelId, object: schema.object },
  };
};

/** Ids of the AI attributes among `attributeIds` that still exist among the object's `attributes`. */
export const liveAiAttributeIds = (
  attributes: readonly Attribute[],
  attributeIds: readonly string[],
): string[] =>
  attributeIds.filter((id) =>
    attributes.some((attribute) => attribute.id === id && attribute.type === AI_ATTRIBUTE_TYPE),
  );
