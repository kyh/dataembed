import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, test } from "node:test";
import { promisify } from "node:util";

import { parseEnv } from "../env";
import { sendsFromTestSender, TEST_SENDER_WARNING } from "./send-email";

const run = promisify(execFile);

const VERIFIED = "Acme <crm@mail.acme.example>";

/** What a server's first load of auth logs, with these settings. */
const bootLog = async (settings: Record<string, string>) => {
  const { EMAIL_FROM: _sender, RESEND_API_KEY: _key, ...inherited } = process.env;
  const { stderr } = await run(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      'await import("./auth.ts"); process.exit();',
    ],
    { cwd: import.meta.dirname, env: { ...inherited, ...settings } },
  );
  return stderr;
};

describe("the sender", () => {
  test("the default sender with a key is Resend's test sender, which reaches almost nobody", () => {
    assert.equal(sendsFromTestSender(parseEnv({ RESEND_API_KEY: "re_test" })), true);
  });

  test("so is any other name on its domain", () => {
    const settings = { EMAIL_FROM: "Acme <onboarding@resend.dev>", RESEND_API_KEY: "re_test" };
    assert.equal(sendsFromTestSender(parseEnv(settings)), true);
  });

  test("a sender of your own is fine, and without a key nothing goes out to warn of", () => {
    const own = parseEnv({ EMAIL_FROM: VERIFIED, RESEND_API_KEY: "re_test" });
    assert.equal(sendsFromTestSender(own), false);
    assert.equal(sendsFromTestSender(parseEnv({})), false);
    assert.equal(sendsFromTestSender(parseEnv({ RESEND_API_KEY: "" })), false);
  });

  test("a server sending from it says so when it boots", async () => {
    const log = await bootLog({ RESEND_API_KEY: "re_test" });
    assert.ok(log.includes(TEST_SENDER_WARNING));
  });

  test("one sending from its own domain doesn't", async () => {
    const log = await bootLog({ EMAIL_FROM: VERIFIED, RESEND_API_KEY: "re_test" });
    assert.ok(!log.includes(TEST_SENDER_WARNING));
  });
});
