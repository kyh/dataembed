/** What a multi-select's menu lists beyond its options, and what closing it saves. */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";

import { allowedOptions } from "../values";

const sameItems = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

/** Saved values none of `options` holds: removed from the field, but still on the record. */
export const unlistedValues = (
  options: readonly { value: string }[],
  saved: readonly string[],
): string[] => saved.filter((item) => !options.some((option) => option.value === item));

/**
 * What closing the menu saves, or undefined when `draft` left `saved` as it was. Values the field
 * no longer allows are left out: the record service refuses any list holding one.
 */
export const draftToCommit = (
  config: AttributeConfig,
  draft: readonly string[],
  saved: readonly string[],
): string[] | undefined => (sameItems(draft, saved) ? undefined : allowedOptions(config, draft));
