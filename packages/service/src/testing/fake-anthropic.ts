/**
 * Test-only: a local stand-in for Anthropic's Messages API, so AI settings can be tested end to end
 * without a real key. `ANTHROPIC_BASE_URL` points the Anthropic provider at it while it runs; it
 * answers `goodKey` with a one-word reply and any other key with the provider's 401. Not imported
 * by application code.
 */
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAnthropic {
  /** The `x-api-key` of every request it answered, in order. */
  keys: string[];
  stop: () => Promise<void>;
}

export const startFakeAnthropic = async (goodKey: string): Promise<FakeAnthropic> => {
  const keys: string[] = [];
  const server = createServer((request, response) => {
    const key = String(request.headers["x-api-key"] ?? "");
    keys.push(key);
    request.resume();
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (key !== goodKey) {
        response.statusCode = 401;
        response.end(
          JSON.stringify({
            error: { message: "invalid x-api-key", type: "authentication_error" },
            type: "error",
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          content: [{ text: "OK", type: "text" }],
          id: "msg_test",
          model: "claude-test",
          role: "assistant",
          stop_reason: "end_turn",
          stop_sequence: null,
          type: "message",
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // SAFETY: a TCP server listening on a host and port reports an AddressInfo.
  const { port } = server.address() as AddressInfo;
  const previous = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}/v1`;
  return {
    keys,
    stop: async () => {
      if (previous === undefined) {
        delete process.env.ANTHROPIC_BASE_URL;
      } else {
        process.env.ANTHROPIC_BASE_URL = previous;
      }
      server.close();
      await once(server, "close");
    },
  };
};
