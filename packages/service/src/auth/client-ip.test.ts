import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { clientIpConfig } from "./client-ip";

describe("clientIpConfig", () => {
  test("a configured header or proxy list is used as given, and isn't spoofable", () => {
    assert.deepEqual(clientIpConfig({ header: "x-real-ip", trustedProxies: [], vercel: true }), {
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
      spoofable: false,
    });
    assert.deepEqual(
      clientIpConfig({ header: undefined, trustedProxies: ["10.0.0.0/8"], vercel: false }),
      { ipAddress: { trustedProxies: ["10.0.0.0/8"] }, spoofable: false },
    );
    assert.deepEqual(
      clientIpConfig({ header: "cf-connecting-ip", trustedProxies: ["::1"], vercel: false }),
      {
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"], trustedProxies: ["::1"] },
        spoofable: false,
      },
    );
  });

  test("Vercel's headers by default on Vercel; elsewhere X-Forwarded-For, flagged spoofable", () => {
    assert.deepEqual(clientIpConfig({ header: undefined, trustedProxies: [], vercel: true }), {
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] },
      spoofable: false,
    });
    assert.deepEqual(clientIpConfig({ header: undefined, trustedProxies: [], vercel: false }), {
      ipAddress: {},
      spoofable: true,
    });
  });
});
