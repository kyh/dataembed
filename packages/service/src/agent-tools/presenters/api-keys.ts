/** The API keys tools' presenters: a new key's token, once. */
import { createApiKeyInput } from "@repo/contract/ai/ai-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { presenter, toJson } from "./presenter";

export const apiKeyPresenters = {
  "apiKeys.create": presenter(createApiKeyInput, async (input, { context }) => {
    const result = await call(appRouter.apiKeys.create, input, { context });
    return {
      apiKey: toJson(result.apiKey),
      note: "The token is shown once: store it now; it can't be read again.",
      token: result.token,
    };
  }),
} satisfies Presenters;
