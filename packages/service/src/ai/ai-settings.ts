/**
 * Workspace AI settings: which provider serves model calls, which model, and the workspace's own
 * provider key (write-only). Changing them is for people signed in to the workspace — keys are
 * credentials — and takes effect on the next model call.
 */
import type {
  AiProvider,
  AiSettings,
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
import { assertAdmin, assertPerson } from "../workspace/workspace-context";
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

/**
 * The stored key after an update: a new key is sealed, `null` clears it, and an omitted key is
 * kept unless the provider changed (a key belongs to the provider it was entered for).
 */
const nextSecret = (
  organizationId: string,
  input: UpdateAiSettingsInput,
  current: { provider: AiProvider; secret: string | null } | undefined,
) => {
  if (input.apiKey === null) {
    return null;
  }
  if (input.apiKey !== undefined) {
    if (input.provider === "gateway") {
      throw badRequest(GATEWAY_KEY_REFUSED);
    }
    return sealSecret(input.apiKey, aiKeyAad(organizationId));
  }
  return current && current.provider === input.provider ? current.secret : null;
};

/** Updates the provider, model and key. Session-only: API keys and agents can't change it. */
export const updateAiSettings = async (
  workspace: WorkspaceContext,
  input: UpdateAiSettingsInput,
): Promise<AiSettings> => {
  assertPerson(workspace);
  assertAdmin(workspace, "change AI settings");
  const { organizationId } = workspace;
  const model = normalizeModelId(input.provider, input.model);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ provider: aiSettings.provider, secret: aiSettings.secret })
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, organizationId))
      .for("update");
    const secret = nextSecret(organizationId, input, current);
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

/**
 * The configuration a test of unsaved settings runs with: the given provider and model, the
 * given key — else the stored key when the provider is the stored one (a key belongs to its
 * provider).
 */
const candidateConfig = (stored: AiConfig, input: TestAiSettingsInput): AiConfig => {
  const model = normalizeModelId(input.provider, input.model);
  if (input.apiKey !== undefined) {
    if (input.provider === "gateway") {
      throw badRequest(GATEWAY_KEY_REFUSED);
    }
    return { ...stored, apiKey: input.apiKey, apiKeyState: "set", model, provider: input.provider };
  }
  if (input.provider === stored.provider) {
    return { ...stored, model };
  }
  return { ...stored, apiKey: null, apiKeyState: "none", model, provider: input.provider };
};

/**
 * One tiny model call; the outcome in words. Without input it tests the saved settings; with
 * input, those unsaved settings (see `candidateConfig`). Nothing is ever saved.
 */
export const testAiSettings = async (
  workspace: WorkspaceContext,
  input?: TestAiSettingsInput,
): Promise<{ message: string; ok: boolean }> => {
  assertPerson(workspace);
  assertAdmin(workspace, "change AI settings");
  const stored = await loadAiConfig(workspace.organizationId);
  const config = input ? candidateConfig(stored, input) : stored;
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
