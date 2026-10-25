import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginSettingInfo } from "@repo/contract/plugin/plugin-schema";

/** Whether a number setting takes whole numbers only (`integer: true` in the manifest). */
export const isIntegerSetting = (setting: PluginSettingInfo): boolean =>
  setting.type === "number" && setting.integer;

const rangeText = (min: number | null, max: number | null): string => {
  if (min !== null && max !== null) {
    return ` from ${min} to ${max}`;
  }
  if (min !== null) {
    return ` of at least ${min}`;
  }
  return max === null ? "" : ` of at most ${max}`;
};

/**
 * Why a setting's draft value can't be saved, or null when it can. Mirrors the server's checks for
 * number settings (bounds, whole numbers), so a bad value never leaves the form. An empty number
 * (null) resets the setting to its default.
 */
export const settingError = (
  setting: PluginSettingInfo,
  value: JsonValue | undefined,
): string | null => {
  if (setting.type !== "number" || value === null || value === undefined) {
    return null;
  }
  const integer = isIntegerSetting(setting);
  const expected = `Enter a ${integer ? "whole number" : "number"}${rangeText(setting.min, setting.max)}.`;
  const number = z.number().finite().safeParse(value);
  if (!number.success) {
    return expected;
  }
  const outOfRange =
    (setting.min !== null && number.data < setting.min) ||
    (setting.max !== null && number.data > setting.max);
  return outOfRange || (integer && !Number.isInteger(number.data)) ? expected : null;
};
