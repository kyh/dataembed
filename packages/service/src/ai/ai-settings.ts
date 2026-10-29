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
import { storedModelId } from "@repo/contract/ai/ai-schema";
import { firstLine } from "@repo/contract/text";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSettings } from "@repo/db/drizzle-schema";
import { classifyModelError, describeModelError } from "@repo/plugin-sdk/model-error";
import { generateText } from "ai";

import type { DbExecutor } from "../crm/db-executor";
import { badRequest } from "../crm/errors";
import { sealSecret } from "../crypto/secret-box";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AiConfig } from "./ai-config";
import { aiKeyAad, loadAiConfig, toAiSettings } from "./ai-config";
import { modelForConfig } from "./model";

const TEST_TIMEOUT_MS = 20_000;
const TEST_MAX_OUTPUT_TOKENS = 16;
/** How much of a provider's own message a failed test shows. */
const MAX_DETAIL_CHARS = 200;
const GATEWAY_KEY_REFUSED =
  "The AI Gateway uses the deployment's credentials. Choose Anthropic or OpenAI to use your own key.";

/** The workspace's AI settings and whether model calls can run. */
export const getAiSettings = async (organizationId: string): Promise<AiSettings> =>
  toAiSettings(await loadAiConfig(organizationId));

/** The model id as stored (`storedModelId`); BAD_REQUEST saying why when the provider can't take it. */
const normalizeModelId = (provider: AiProvider, model: string) => {
  const stored = storedModelId(provider, model);
  if (!stored.ok) {
    throw badRequest(stored.message);
  }
  return stored.modelId;
};

/** Stores the provider, model and sealed key (null: none) together, replacing what was stored. */
const saveSettings = async (
  executor: DbExecutor,
  organizationId: string,
  settings: { model: string; provider: AiProvider; secret: string | null },
) => {
  await executor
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
    await saveSettings(tx, organizationId, { model, provider: input.provider, secret });
  });
  return getAiSettings(organizationId);
};

/**
 * Why a test call failed (`describeModelError`). Only admins test settings, so a request the
 * provider refused for a reason no kind names shows the first line of the provider's own
 * message, which says what to change.
 */
export const describeTestFailure = (cause: unknown): string => {
  const { kind, message, status } = classifyModelError(cause);
  return kind === "failed" && status !== undefined && status < 500
    ? `The provider rejected the request: ${firstLine(message, MAX_DETAIL_CHARS)}`
    : describeModelError(cause);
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
    return { message: describeTestFailure(error), ok: false };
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
    await saveSettings(db, organizationId, { model, provider: input.provider, secret: null });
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
  await saveSettings(db, organizationId, {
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
