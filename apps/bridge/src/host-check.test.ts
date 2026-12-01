import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addressProblem, resolveTarget, TargetRefusedError } from "./host-check.ts";

describe("what the bridge connects to", () => {
  test("loopback, private ranges, Tailscale's and public addresses pass", () => {
    for (const address of [
      "127.0.0.1",
      "::1",
      "10.1.2.3",
      "172.16.0.10",
      "192.168.1.20",
      "100.64.0.1",
      "100.101.102.103",
      "100.127.255.254",
      "fd7a:115c:a1e0::1",
      "8.8.8.8",
      "::ffff:127.0.0.1",
    ]) {
      assert.equal(addressProblem(address), null, address);
    }
  });

  test("link-local (a cloud's metadata service), multicast, broadcast, unspecified and reserved never do", () => {
    for (const address of [
      "169.254.169.254",
      "fe80::1",
      "224.0.0.1",
      "255.255.255.255",
      "0.0.0.0",
      "::",
      "240.0.0.1",
      "::ffff:169.254.169.254",
      "fe80::1%en0",
      "not-an-address",
    ]) {
      assert.notEqual(addressProblem(address), null, address);
    }
  });

  test("a name resolves here; an address any of its answers refuses is refused", async () => {
    assert.match(await resolveTarget("localhost"), /^(?:127\.0\.0\.1|::1)$/u);
    assert.equal(await resolveTarget("100.64.10.20"), "100.64.10.20");
    await assert.rejects(resolveTarget("169.254.169.254"), TargetRefusedError);
  });
});
