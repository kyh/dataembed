/**
 * A value typed into an AI field's "Edit value" form, as the field stores it: the draft's text
 * read by the field's output type. The server checks it again (`storedAiValueSchema`).
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { parseWebUrl } from "@repo/plugin-sdk/util";

import type { OutputType } from "../config";

/** The value a draft saves (null clears the field), or what to fix. */
export const editedValue = (
  outputType: OutputType,
  draft: string,
): { value: JsonValue } | { error: string } => {
  const text = draft.trim();
  if (text === "") {
    return { value: null };
  }
  switch (outputType) {
    case "number": {
      const number = Number(text);
      return Number.isFinite(number) ? { value: number } : { error: "Enter a number." };
    }
    case "checkbox": {
      return { value: text === "true" };
    }
    case "url": {
      const url = parseWebUrl(text);
      return url ? { value: url.toString() } : { error: "Enter a web address like acme.com." };
    }
    default: {
      // Text keeps what was typed; options, verdicts and dates are picked whole.
      return { value: outputType === "text" ? draft : text };
    }
  }
};
