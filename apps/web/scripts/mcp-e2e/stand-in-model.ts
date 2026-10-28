/**
 * A stand-in for Anthropic's Messages API, so a workspace can store an Anthropic key without a
 * real one: the dev server's `ANTHROPIC_BASE_URL` points the Anthropic provider here. It answers
 * `STAND_IN_MODEL_KEY` with a one-word reply and any other key with the provider's 401, so
 * `ai_set_api_key` stores the first and refuses a bogus one. The copilot itself runs on eve's
 * deterministic mock model (`EVE_MOCK_AUTHORED_MODELS=1`), which never calls it.
 */
import { startFakeAnthropic } from "@repo/service/testing/fake-anthropic";

export const STAND_IN_MODEL_KEY = "sk-ant-dataembed-e2e";
export const STAND_IN_MODEL_ID = "claude-e2e";

/** Serves the stand-in at `baseUrl` (`http://127.0.0.1:<port>/v1`) until `stop`. */
export const startStandInModel = (baseUrl: string) =>
  startFakeAnthropic(STAND_IN_MODEL_KEY, { baseUrl });
