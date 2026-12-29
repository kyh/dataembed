import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { before, describe, test } from "node:test";

import { parseEnv } from "../env.ts";
import { inheritedEnv } from "../testing/env.ts";
import type { EmailMessage, EmailMode } from "./send-email.ts";
import { deliverEmail, emailModeOf, emailModeWarning } from "./send-email.ts";

const VERIFIED = "Acme <crm@mail.acme.example>";

const RESEND: EmailMode = { apiKey: "re_test", from: VERIFIED, kind: "resend" };

const MESSAGE: EmailMessage = {
  label: "invitation inv_123",
  subject: "You're invited",
  text: "Open https://crm.example.com/invite/inv_123",
  to: "ada@example.com",
};

const warningOf = (settings: Record<string, string>, production = false) =>
  emailModeWarning(emailModeOf(parseEnv(settings), production));

const bootLog = (settings: Record<string, string>) => {
  const {
    EMAIL_FROM: _sender,
    NODE_ENV: _mode,
    RESEND_API_KEY: _key,
    ...inherited
  } = inheritedEnv();

  const { status, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", 'await import("./auth.ts"); process.exit();'],
    { cwd: import.meta.dirname, encoding: "utf-8", env: { ...inherited, ...settings } },
  );

  assert.equal(status, 0, stderr);

  return stderr;
};

const linesOf = (mock: { mock: { calls: { arguments: unknown[] }[] } }) =>
  mock.mock.calls.map(({ arguments: parts }) => parts.map(String).join(" ")).join("\n");

describe("the email mode", () => {
  test("a key sends through Resend from EMAIL_FROM, in development and production alike", () => {
    for (const production of [false, true]) {
      assert.deepEqual(
        emailModeOf(parseEnv({ EMAIL_FROM: VERIFIED, RESEND_API_KEY: "re_test" }), production),
        RESEND,
      );
    }
  });

  test("without a key, development logs email and production sends none", () => {
    assert.deepEqual(emailModeOf(parseEnv({}), false), { kind: "log" });
    assert.deepEqual(emailModeOf(parseEnv({}), true), { kind: "off" });
    assert.deepEqual(emailModeOf(parseEnv({ RESEND_API_KEY: "  " }), true), { kind: "off" });
  });
});

describe("the boot warning", () => {
  test("Resend's test sender reaches almost nobody, whatever name is on its domain", () => {
    const warning = warningOf({ RESEND_API_KEY: "re_test" });
    assert.match(warning ?? "", /resend\.dev/u);
    const named = { EMAIL_FROM: "Acme <onboarding@resend.dev>", RESEND_API_KEY: "re_test" };
    assert.equal(warningOf(named), warning);
    assert.equal(warningOf({ EMAIL_FROM: "  ", RESEND_API_KEY: "re_test" }), warning, "blank");
  });

  test("a sender of your own and a development log need none; production without a key does", () => {
    assert.equal(warningOf({ EMAIL_FROM: VERIFIED, RESEND_API_KEY: "re_test" }), null);
    assert.equal(warningOf({}), null);
    assert.match(warningOf({}, true) ?? "", /sends no email/u);
  });

  describe("when a server boots", () => {
    const logs = { keyless: "", ownDomain: "", testSender: "" };

    before(() => {
      logs.keyless = bootLog({ NODE_ENV: "production" });
      logs.ownDomain = bootLog({ EMAIL_FROM: VERIFIED, RESEND_API_KEY: "re_test" });
      logs.testSender = bootLog({ RESEND_API_KEY: "re_test" });
    });

    test("one sending from the test sender says so", () => {
      assert.ok(logs.testSender.includes(warningOf({ RESEND_API_KEY: "re_test" }) ?? "?"));
    });

    test("one sending from its own domain doesn't", () => {
      assert.ok(!logs.ownDomain.includes("resend.dev"));
    });

    test("production without a key says it sends no email", () => {
      assert.ok(logs.keyless.includes(warningOf({}, true) ?? "?"));
    });
  });
});

describe("delivering an email", () => {
  test("Resend accepting it is sent, posted with the key and from EMAIL_FROM", async (t) => {
    const fetched = t.mock.method(
      globalThis,
      "fetch",
      async () => await Promise.resolve(new Response("{}", { status: 200 })),
    );

    assert.equal(await deliverEmail(MESSAGE, RESEND), "sent");
    const [url, init] = fetched.mock.calls[0]?.arguments ?? [];
    assert.ok(url !== undefined, "fetch was called");
    assert.equal(new Request(url).url, "https://api.resend.com/emails");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer re_test");
    assert.ok((headers.get("idempotency-key") ?? "") !== "");
    assert.deepEqual(await new Response(init?.body).json(), {
      from: VERIFIED,
      subject: MESSAGE.subject,
      text: MESSAGE.text,
      to: MESSAGE.to,
    });
  });

  test("Resend refusing it is failed, never a throw or a retry, and the log names the label, not the address", async (t) => {
    const fetched = t.mock.method(
      globalThis,
      "fetch",
      async () =>
        await Promise.resolve(
          new Response(
            '{"statusCode":422,"message":"Invalid from","name":"invalid_from_address"}',
            {
              status: 422,
            },
          ),
        ),
    );

    const errors = t.mock.method(console, "error", () => {});
    assert.equal(await deliverEmail(MESSAGE, RESEND), "failed");
    assert.equal(fetched.mock.callCount(), 1);
    const logged = linesOf(errors);
    assert.match(logged, /invitation inv_123/u);
    assert.match(logged, /422/u);
    assert.ok(!logged.includes(MESSAGE.to));
  });

  test("Resend out of reach is failed too", async (t) => {
    t.mock.method(
      globalThis,
      "fetch",
      async () => await Promise.reject(new TypeError("fetch failed")),
    );
    t.mock.method(console, "error", () => {});
    assert.equal(await deliverEmail(MESSAGE, RESEND), "failed");
  });

  test("a send Resend may not have got is tried once more under the same key, so it can't go out twice", async (t) => {
    let attempts = 0;

    const fetched = t.mock.method(globalThis, "fetch", async () => {
      attempts += 1;

      return attempts === 1
        ? await Promise.reject(new TypeError("fetch failed"))
        : await Promise.resolve(new Response('{"id":"email_1"}', { status: 200 }));
    });

    assert.equal(await deliverEmail(MESSAGE, RESEND), "sent");

    const keys = fetched.mock.calls.map(({ arguments: [, init] }) =>
      new Headers(init?.headers).get("idempotency-key"),
    );

    assert.equal(keys.length, 2);
    assert.ok((keys[0] ?? "") !== "");
    assert.equal(keys[0], keys[1]);
  });

  test("a development server logs it, address and body included", async (t) => {
    const logs = t.mock.method(console, "log", () => {});
    assert.equal(await deliverEmail(MESSAGE, { kind: "log" }), "logged");
    const logged = linesOf(logs);
    assert.ok(logged.includes(MESSAGE.to));
    assert.ok(logged.includes(MESSAGE.text));
  });

  test("a deployment that sends none answers off, fetching nothing and logging neither address nor body", async (t) => {
    const fetched = t.mock.method(
      globalThis,
      "fetch",
      async () => await Promise.resolve(new Response("{}", { status: 200 })),
    );

    const warnings = t.mock.method(console, "warn", () => {});
    assert.equal(await deliverEmail(MESSAGE, { kind: "off" }), "off");
    assert.equal(fetched.mock.callCount(), 0);
    const logged = linesOf(warnings);
    assert.match(logged, /invitation inv_123/u);
    assert.ok(!logged.includes(MESSAGE.to));
    assert.ok(!logged.includes(MESSAGE.text));
  });
});
