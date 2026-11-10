import { createApiKeyInput, createdApiKeySchema } from "@repo/contract/ai/ai-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { answerPresenter, toJson } from "./presenter";

export const apiKeyPresenters = {
  "apiKeys.create": answerPresenter(
    createApiKeyInput,
    (input, context) => call(appRouter.apiKeys.create, input, { context }),
    createdApiKeySchema,
    ({ apiKey, token }) => ({
      apiKey: toJson(apiKey),
      note: "The token is shown once: store it now; it can't be read again.",
      token,
    }),
  ),
} satisfies Presenters;
