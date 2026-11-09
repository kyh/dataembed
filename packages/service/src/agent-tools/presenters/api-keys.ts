/** The API keys tools' presenters: a new key's token, once. */
import type { CreatedApiKey } from "@repo/contract/ai/ai-schema";
import { createApiKeyInput } from "@repo/contract/ai/ai-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { presenter, toJson } from "./presenter";

/** A key just made, as agents read it: with a word to store its token now. */
export const presentCreatedKey = ({ apiKey, token }: CreatedApiKey): JsonValue => ({
  apiKey: toJson(apiKey),
  note: "The token is shown once: store it now; it can't be read again.",
  token,
});

export const apiKeyPresenters = {
  "apiKeys.create": presenter(createApiKeyInput, async (input, { context }) =>
    presentCreatedKey(await call(appRouter.apiKeys.create, input, { context })),
  ),
} satisfies Presenters;
