// One AES-GCM envelope per workspace and plugin, bound to both; the manifest's env var is the
// fallback. Write-only: the API only says whether one is set.
import type { PluginSecretInfo } from "@repo/contract/plugin/plugin-schema";
import type { PluginManifest, SecretDescriptor } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { badRequest } from "../crm/errors";
import { openSecret, SecretBoxError, sealSecret } from "../crypto/secret-box";

const MAX_SECRET_CHARS = 4000;

const secretMapSchema = z.record(z.string(), z.string());

export const pluginSecretsAad = (organizationId: string, pluginId: string) =>
  `${organizationId}:plugin:${pluginId}`;

const declared = (manifest: PluginManifest, key: string): SecretDescriptor | undefined =>
  Object.hasOwn(manifest.secrets, key) ? manifest.secrets[key] : undefined;

/** An envelope that no longer opens (the key changed) reads as empty and is reported once. */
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

const envValue = (descriptor: SecretDescriptor) => {
  const value = descriptor.env ? process.env[descriptor.env]?.trim() : undefined;
  return value || null;
};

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
