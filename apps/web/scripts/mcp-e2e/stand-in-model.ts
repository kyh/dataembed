/**
 * A stand-in for Anthropic's Messages API, so a workspace can store an Anthropic key without a
 * real one: the dev server's `ANTHROPIC_BASE_URL` points the Anthropic provider here. It answers
 * `STAND_IN_MODEL_KEY` with a one-word reply and any other key with the provider's 401, so
 * `ai_set_api_key` stores the first and refuses a bogus one. The copilot itself runs on eve's
 * deterministic mock model (`EVE_MOCK_AUTHORED_MODELS=1`), which never calls it.
 */
import { once } from "node:events";
import { createServer } from "node:http";

export const STAND_IN_MODEL_KEY = "sk-ant-dataembed-e2e";
export const STAND_IN_MODEL_ID = "claude-e2e";

const reply = (key: string) =>
  key === STAND_IN_MODEL_KEY
    ? {
        body: {
          content: [{ text: "OK", type: "text" }],
          id: "msg_e2e",
          model: STAND_IN_MODEL_ID,
          role: "assistant",
          stop_reason: "end_turn",
          stop_sequence: null,
          type: "message",
          usage: { input_tokens: 1, output_tokens: 1 },
        },
        status: 200,
      }
    : {
        body: {
          error: { message: "invalid x-api-key", type: "authentication_error" },
          type: "error",
        },
        status: 401,
      };

/** Serves the stand-in at `baseUrl` (`http://127.0.0.1:<port>/v1`) until `stop`. */
export const startStandInModel = async (baseUrl: string) => {
  const { hostname, port } = new URL(baseUrl);
  const server = createServer((request, response) => {
    const key = String(request.headers["x-api-key"] ?? "");
    request.resume();
    request.on("end", () => {
      const { body, status } = reply(key);
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(body));
    });
  });
  server.listen(Number(port), hostname);
  await once(server, "listening");
  return {
    stop: async () => {
      server.close();
      await once(server, "close");
    },
  };
};
