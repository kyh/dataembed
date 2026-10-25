/**
 * Plugin secrets: API keys a manifest declares (`secrets: { key: { label, env? } }`). A workspace
 * stores its own values as one AES-GCM envelope of a JSON map in `plugin_installation.secrets`,
 * bound to the workspace and plugin; when it stores none, the deployment's environment variable
 * (`descriptor.env`) is the fallback. Values are write-only: the API only says whether one is set.
 */
import type { PluginSecretInfo } from "@repo/contract/plugin/plugin-schema";
import type { PluginManifest, SecretDescriptor } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { badRequest } from "../crm/errors";
import { openSecret, SecretBoxError, sealSecret } from "../crypto/secret-box";

const MAX_SECRET_CHARS = 4000;

const secretMapSchema = z.record(z.string(), z.string());

/** Additional data binding a plugin's secret envelope to its workspace and plugin. */
export const pluginSecretsAad = (organizationId: string, pluginId: string) =>
  `${organizationId}:plugin:${pluginId}`;

const declared = (manifest: PluginManifest, key: string): SecretDescriptor | undefined =>
  Object.hasOwn(manifest.secrets, key) ? manifest.secrets[key] : undefined;

/**
 * The workspace's stored secret values. An envelope that no longer opens (the encryption key
 * changed) reads as empty — the values have to be entered again — and is reported once.
 */
export const openPluginSecrets = (
  envelope: string | null,
  organizationId: string,
  pluginId: string,
): Map<string, string> => {
  if (!envelope) {
    return new Map();
  }
  try {
    const plaintext = openSecret(envelope, pluginSecretsAad(organizationId, pluginId));
    return new Map(Object.entries(secretMapSchema.parse(JSON.parse(plaintext))));
  } catch (error) {
    if (error instanceof SecretBoxError || error instanceof SyntaxError) {
      console.warn(`[plugins] ${pluginId} secrets for ${organizationId} can't be read`, error);
      return new Map();
    }
    throw error;
  }
};

/** Seals a secret map (null when empty, so the column stays clear). */
export const sealPluginSecrets = (
  values: ReadonlyMap<string, string>,
  organizationId: string,
  pluginId: string,
) =>
  values.size === 0
    ? null
    : sealSecret(
        JSON.stringify(Object.fromEntries(values)),
        pluginSecretsAad(organizationId, pluginId),
      );

/** The deployment's fallback value for a secret, from its declared environment variable. */
const envValue = (descriptor: SecretDescriptor) => {
  const value = descriptor.env ? process.env[descriptor.env]?.trim() : undefined;
  return value || null;
};

/** A secret's value: the workspace's own, else the env fallback, else null (also for unknown keys). */
export const resolvePluginSecret = (
  manifest: PluginManifest,
  stored: ReadonlyMap<string, string>,
  key: string,
) => {
  const descriptor = declared(manifest, key);
  if (!descriptor) {
    return null;
  }
  return stored.get(key) ?? envValue(descriptor);
};

/** The secrets as the plugins API lists them: whether each is set, never the value. */
export const secretInfos = (
  manifest: PluginManifest,
  stored: ReadonlyMap<string, string>,
): PluginSecretInfo[] =>
  Object.entries(manifest.secrets).map(([key, descriptor]) => ({
    description: descriptor.description ?? null,
    envFallback: envValue(descriptor) !== null,
    isSet: stored.has(key),
    key,
    label: descriptor.label,
  }));

/**
 * Applies a secrets update: a string sets the value (trimmed; blank clears it), `null` clears it,
 * omitted keys are kept. Undeclared keys are BAD_REQUEST.
 */
export const applySecretsUpdate = (
  manifest: PluginManifest,
  stored: ReadonlyMap<string, string>,
  update: Readonly<Record<string, string | null>>,
) => {
  const next = new Map(stored);
  for (const [key, value] of Object.entries(update)) {
    const descriptor = declared(manifest, key);
    if (!descriptor) {
      throw badRequest(`${manifest.name} has no secret "${key}".`);
    }
    const trimmed = value?.trim() ?? "";
    if (trimmed.length > MAX_SECRET_CHARS) {
      throw badRequest(`${descriptor.label} is too long.`);
    }
    if (trimmed.length === 0) {
      next.delete(key);
    } else {
      next.set(key, trimmed);
    }
  }
  return next;
};
