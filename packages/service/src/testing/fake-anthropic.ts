/**
 * Test-only: a local stand-in for Anthropic's Messages API, so AI settings can be tested end to end
 * without a real key. It answers `goodKey` with a one-word reply and any other key with the
 * provider's 401. By default it listens on a free port and points this process's Anthropic
 * provider at it (`ANTHROPIC_BASE_URL`) while it runs; given a `baseUrl`, it listens there and
 * leaves the environment alone (the MCP e2e serves the dev server's `ANTHROPIC_BASE_URL`). Not
 * imported by application code.
 */
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAnthropic {
  /** The `x-api-key` of every request it answered, in order. */
  keys: string[];
  stop: () => Promise<void>;
}

export const startFakeAnthropic = async (
  goodKey: string,
  { baseUrl }: { baseUrl?: string } = {},
): Promise<FakeAnthropic> => {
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
  const stopServer = async () => {
    server.close();
    await once(server, "close");
  };
  if (baseUrl !== undefined) {
    const { hostname, port } = new URL(baseUrl);
    server.listen(Number(port), hostname);
    await once(server, "listening");
    return { keys, stop: stopServer };
  }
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
      await stopServer();
    },
  };
};
