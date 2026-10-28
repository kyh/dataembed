/**
 * Workspace AI settings: which provider serves model calls, which model, and the workspace's own
 * provider key (write-only). The provider and model are settings; the key is a credential, set
 * with its provider and model in one call (`setAiApiKey`) after a test call with it. Changes take
 * effect on the next model call.
 */
import type {
  AiProvider,
  AiSettings,
  SetAiApiKeyInput,
  TestAiSettingsInput,
  UpdateAiSettingsInput,
} from "@repo/contract/ai/ai-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSettings } from "@repo/db/drizzle-schema";
import { generateText } from "ai";

import { badRequest } from "../crm/errors";
import { sealSecret } from "../crypto/secret-box";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AiConfig } from "./ai-config";
import { aiKeyAad, loadAiConfig, toAiSettings } from "./ai-config";
import { modelForConfig } from "./model";
import { describeModelError } from "./model-errors";

const TEST_TIMEOUT_MS = 20_000;
const TEST_MAX_OUTPUT_TOKENS = 16;
const GATEWAY_KEY_REFUSED =
  "The AI Gateway uses the deployment's credentials. Choose Anthropic or OpenAI to use your own key.";

/** The workspace's AI settings and whether model calls can run. */
export const getAiSettings = async (organizationId: string): Promise<AiSettings> =>
  toAiSettings(await loadAiConfig(organizationId));

/** True when the workspace can make model calls. */
export const isAiReady = async (organizationId: string) => {
  const settings = await getAiSettings(organizationId);
  return settings.ready;
};

/**
 * The model id as stored: gateway ids must be `vendor/model`; a BYO id written in gateway form
 * for its own vendor (`anthropic/claude-…` with Anthropic) is reduced to the provider-native id.
 */
const normalizeModelId = (provider: AiProvider, model: string) => {
  if (provider === "gateway") {
    if (!/^[^/\s]+\/[^/\s]+$/u.test(model)) {
      throw badRequest(
        'AI Gateway model ids look like "vendor/model", e.g. "anthropic/claude-sonnet-5".',
      );
    }
    return model;
  }
  const native = model.startsWith(`${provider}/`) ? model.slice(provider.length + 1) : model;
  if (native.length === 0 || native.includes("/")) {
    throw badRequest(`Use the ${provider} model id itself, without a vendor prefix.`);
  }
  return native;
};

/** Stores the provider, model and sealed key (null: none) together, replacing what was stored. */
const saveSettings = async (
  organizationId: string,
  settings: { model: string; provider: AiProvider; secret: string | null },
) => {
  await db
    .insert(aiSettings)
    .values({ organizationId, ...settings })
    .onConflictDoUpdate({ set: settings, target: aiSettings.organizationId });
};

/**
 * Chooses the provider and model. The stored key stays only while the provider does: a key
 * belongs to the provider it was entered for, so switching drops it.
 */
export const updateAiSettings = async (
  workspace: WorkspaceContext,
  input: UpdateAiSettingsInput,
): Promise<AiSettings> => {
  const { organizationId } = workspace;
  const model = normalizeModelId(input.provider, input.model);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ provider: aiSettings.provider, secret: aiSettings.secret })
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, organizationId))
      .for("update");
    const secret = current && current.provider === input.provider ? current.secret : null;
    await tx
      .insert(aiSettings)
      .values({ model, organizationId, provider: input.provider, secret })
      .onConflictDoUpdate({
        set: { model, provider: input.provider, secret },
        target: aiSettings.organizationId,
      });
  });
  return getAiSettings(organizationId);
};

/** One tiny model call with `config`; the outcome in words. */
const tryModel = async (config: AiConfig): Promise<{ message: string; ok: boolean }> => {
  const resolved = modelForConfig(config);
  if (!resolved) {
    return { message: toAiSettings(config).statusMessage ?? "AI is not configured.", ok: false };
  }
  try {
    await generateText({
      abortSignal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      maxOutputTokens: TEST_MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      model: resolved.model,
      prompt: "Reply with the single word OK.",
    });
    return { message: `${resolved.modelId} answered.`, ok: true };
  } catch (error) {
    return { message: describeModelError(error), ok: false };
  }
};

/**
 * Stores the workspace's own Anthropic or OpenAI key with the provider and model it serves, once a
 * test call with that model succeeded (BAD_REQUEST with the test's message otherwise, and nothing
 * is stored). `null` clears the stored key and keeps the provider and model given.
 */
export const setAiApiKey = async (
  workspace: WorkspaceContext,
  input: SetAiApiKeyInput,
): Promise<AiSettings> => {
  const { organizationId } = workspace;
  const model = normalizeModelId(input.provider, input.model);
  if (input.apiKey === null) {
    await saveSettings(organizationId, { model, provider: input.provider, secret: null });
    return getAiSettings(organizationId);
  }
  if (input.provider === "gateway") {
    throw badRequest(GATEWAY_KEY_REFUSED);
  }
  const stored = await loadAiConfig(organizationId);
  const tested = await tryModel({
    ...stored,
    apiKey: input.apiKey,
    apiKeyState: "set",
    model,
    provider: input.provider,
  });
  if (!tested.ok) {
    throw badRequest(`The key wasn't saved: ${tested.message}`);
  }
  await saveSettings(organizationId, {
    model,
    provider: input.provider,
    secret: sealSecret(input.apiKey, aiKeyAad(organizationId)),
  });
  return getAiSettings(organizationId);
};

/**
 * The configuration a test runs with: the stored one, with another provider or model when given.
 * The stored key goes only with the stored provider (a key belongs to its provider).
 */
const candidateConfig = (stored: AiConfig, input: TestAiSettingsInput): AiConfig => {
  const provider = input.provider ?? stored.provider;
  const model = normalizeModelId(provider, input.model ?? stored.model);
  return provider === stored.provider
    ? { ...stored, model }
    : { ...stored, apiKey: null, apiKeyState: "none", model, provider };
};

/** One tiny model call with the stored settings, or another provider or model; nothing is saved. */
export const testAiSettings = async (
  workspace: WorkspaceContext,
  input: TestAiSettingsInput,
): Promise<{ message: string; ok: boolean }> =>
  tryModel(candidateConfig(await loadAiConfig(workspace.organizationId), input));
