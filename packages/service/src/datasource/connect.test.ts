import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { DataSourceError } from "./errors";
import {
  classifyConnectionError,
  isConnectionFailure,
  normalizeHost,
  resolveHost,
  tlsOptionsFor,
} from "./connect";
import { isBlockedAddress } from "./ip-address";

const connectionKindOf = (error: Error) =>
  error instanceof DataSourceError ? error.connectionKind : null;

const hasConnectionKind = (kind: string) => (thrown: Error) => connectionKindOf(thrown) === kind;

const lookupTo = (addresses: string[]) => () => Promise.resolve(addresses);

const READER = { database: "crm", username: "reader" };

const loginTo = (host: string, login = READER) => ({ ...login, host });

const refusedAsPrivate = () => resolveHost(loginTo("127.0.0.1"), { trust: "public" });

const hasMessage = (pattern: RegExp) => (thrown: Error) => pattern.test(thrown.message);

const withEnvironment = async (
  name: "NODE_ENV" | "POSTGRES_URL",
  value: string,
  work: () => Promise<void>,
) => {
  const previous = process.env[name];
  process.env[name] = value;
  try {
    await work();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = previous;
    }
  }
};

const withCode = (code: string) => Object.assign(new Error(`failure ${code}`), { code });

describe("normalizeHost", () => {
  test("accepts bare names and IP literals", () => {
    assert.equal(normalizeHost("  DB.Example.com "), "db.example.com");
    assert.equal(normalizeHost("203.0.113.9"), "203.0.113.9");
    assert.equal(normalizeHost("2001:4860::8888"), "2001:4860::8888");
    assert.equal(normalizeHost("[2001:4860::8888]"), "2001:4860::8888");
  });

  test("rejects sockets, host lists, URL syntax, whitespace and empties", () => {
    for (const host of [
      "",
      "   ",
      "/var/run/postgresql",
      "a.com,b.com",
      "user@a.com",
      "a.com?sslmode=disable",
      "a.com#x",
      "a .com",
      "a\tcom",
      "fe80::1%eth0",
      "a.com:5432",
      "[a.com]",
      "x".repeat(254),
      "a\u0000b",
    ]) {
      assert.throws(() => normalizeHost(host), hasConnectionKind("blocked_host"), host);
    }
  });
});

describe("IP classification", () => {
  test("blocks private, loopback, link-local, CGNAT, multicast and reserved IPv4", () => {
    for (const address of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "100.127.255.255",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.8",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.7",
      "224.0.0.1",
      "239.255.255.250",
      "240.0.0.1",
      "255.255.255.255",
    ]) {
      assert.equal(isBlockedAddress(address), true, address);
    }
  });

  test("allows public IPv4", () => {
    for (const address of [
      "8.8.8.8",
      "1.1.1.1",
      "100.63.255.255",
      "100.128.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "52.1.2.3",
    ]) {
      assert.equal(isBlockedAddress(address), false, address);
    }
  });

  test("blocks reserved IPv6 and IPv6 forms that embed a private IPv4", () => {
    for (const address of [
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "::ffff:0:a00:1",
      "::127.0.0.1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::1",
      "2002:c0a8:0101::1",
      "2001:db8::1",
      "2001::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "100::1",
    ]) {
      assert.equal(isBlockedAddress(address), true, address);
    }
  });

  test("allows public IPv6, including embeddings of public IPv4", () => {
    for (const address of [
      "2001:4860:4860::8888",
      "2606:4700::1111",
      "::ffff:8.8.8.8",
      "64:ff9b::808:808",
      "2002:0808:0808::1",
    ]) {
      assert.equal(isBlockedAddress(address), false, address);
    }
  });

  test("fails closed on anything that is not an IP literal", () => {
    assert.equal(isBlockedAddress("example.com"), true);
    assert.equal(isBlockedAddress(""), true);
  });

  test("blocks the anycast ranges ipaddr.js reserves: AS112 and AMT, embedded too", () => {
    for (const address of [
      "192.31.196.1",
      "192.52.193.1",
      "192.175.48.1",
      "2620:4f:8000::1",
      "::ffff:192.175.48.1",
      "64:ff9b::c0af:3001",
      "2002:c0af:3001::1",
    ]) {
      assert.equal(isBlockedAddress(address), true, address);
    }
  });

  test("fails closed on a zone id, whatever the address", () => {
    assert.equal(isBlockedAddress("2001:4860::8888%eth0"), true);
  });
});

describe("resolveHost", () => {
  test("pins the first address and keeps the name for TLS", async () => {
    const resolved = await resolveHost(loginTo("DB.example.com"), {
      lookup: lookupTo(["8.8.8.8", "2001:4860:4860::8888"]),
      trust: "public",
    });
    assert.deepEqual(resolved, {
      address: "8.8.8.8",
      addresses: ["8.8.8.8", "2001:4860:4860::8888"],
      servername: "db.example.com",
    });
  });

  test("uses IP literals as-is, without a server name", async () => {
    const resolved = await resolveHost(loginTo("8.8.4.4"), { trust: "public" });
    assert.deepEqual(resolved, { address: "8.8.4.4", addresses: ["8.8.4.4"], servername: null });
  });

  test("blocks a name if any address is private", async () => {
    await assert.rejects(
      resolveHost(loginTo("rebind.example.com"), {
        lookup: lookupTo(["8.8.8.8", "127.0.0.1"]),
        trust: "public",
      }),
      hasConnectionKind("blocked_host"),
    );
    await assert.rejects(
      resolveHost(loginTo("169.254.169.254"), { trust: "public" }),
      hasConnectionKind("blocked_host"),
    );
  });

  test("allows private addresses to a private or the deployment's own host", async () => {
    for (const trust of ["private", "deployment"] as const) {
      const resolved = await resolveHost(loginTo("localhost"), {
        lookup: lookupTo(["127.0.0.1"]),
        trust,
      });
      assert.equal(resolved.address, "127.0.0.1", trust);
    }
  });

  describe("a private address", () => {
    test("in development, the refusal names the setting that lifts it", async () => {
      await withEnvironment("NODE_ENV", "development", async () => {
        await assert.rejects(refusedAsPrivate(), hasMessage(/private or reserved/u));
        await assert.rejects(
          refusedAsPrivate(),
          hasMessage(/DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true and restart/u),
        );
      });
    });

    test("in production it doesn't: only whoever runs the server could use it", async () => {
      await withEnvironment("NODE_ENV", "production", async () => {
        await assert.rejects(refusedAsPrivate(), hasMessage(/private or reserved/u));
        await assert.rejects(refusedAsPrivate(), (thrown: Error) => {
          assert.doesNotMatch(thrown.message, /DATA_SOURCE_ALLOW_PRIVATE_HOSTS/u);
          return true;
        });
      });
    });
  });

  describe("our own database", () => {
    const POOLER = "aws-0-us-east-1.pooler.supabase.com";
    const OURS = `postgresql://postgres.ours:secret@${POOLER}:6543/postgres`;
    const options = { lookup: lookupTo(["8.8.8.8"]), trust: "public" } as const;
    const ownLogin = { database: "postgres", username: "postgres.ours" };

    test("is refused for what it is, not as a private address", async () => {
      await withEnvironment("POSTGRES_URL", OURS, async () => {
        await assert.rejects(
          resolveHost(loginTo(POOLER.toUpperCase(), ownLogin), options),
          (thrown: Error) => {
            assert.equal(connectionKindOf(thrown), "blocked_host");
            assert.match(thrown.message, /database Dataembed itself runs on/u);
            assert.doesNotMatch(thrown.message, /private or reserved/u);
            return true;
          },
        );
      });
    });

    test("another tenant of a shared pooler's host isn't ours", async () => {
      await withEnvironment("POSTGRES_URL", OURS, async () => {
        for (const login of [
          { database: "postgres", username: "postgres.theirs" },
          { database: "theirs", username: "postgres.ours" },
        ]) {
          const resolved = await resolveHost(loginTo(POOLER, login), options);
          assert.equal(resolved.address, "8.8.8.8", login.username);
        }
      });
    });

    test("reads the URL's escapes, as the driver does", async () => {
      const url = "postgresql://app%40corp:secret@db.example.com/my%20crm";
      await withEnvironment("POSTGRES_URL", url, async () => {
        await assert.rejects(
          resolveHost(
            loginTo("db.example.com", { database: "my crm", username: "app@corp" }),
            options,
          ),
          hasConnectionKind("blocked_host"),
        );
      });
    });

    test("what the URL leaves out matches anything: it could be any of them", async () => {
      await withEnvironment("POSTGRES_URL", "postgresql://db.example.com", async () => {
        await assert.rejects(
          resolveHost(loginTo("db.example.com"), options),
          hasConnectionKind("blocked_host"),
        );
      });
    });

    test("a URL that can't be read refuses nothing", async () => {
      for (const url of ["not a url", ""]) {
        await withEnvironment("POSTGRES_URL", url, async () => {
          const resolved = await resolveHost(loginTo("db.example.com"), options);
          assert.equal(resolved.address, "8.8.8.8");
        });
      }
    });

    test("development's setting lifts it, as does the deployment's own host", async () => {
      await withEnvironment("POSTGRES_URL", OURS, async () => {
        for (const trust of ["private", "deployment"] as const) {
          const resolved = await resolveHost(loginTo(POOLER, ownLogin), { ...options, trust });
          assert.equal(resolved.address, "8.8.8.8", trust);
        }
      });
    });
  });

  test("reports resolution failures as unreachable", async () => {
    await assert.rejects(
      resolveHost(loginTo("missing.example.com"), {
        lookup: () => Promise.reject(withCode("ENOTFOUND")),
        trust: "public",
      }),
      hasConnectionKind("unreachable"),
    );
    await assert.rejects(
      resolveHost(loginTo("empty.example.com"), { lookup: lookupTo([]), trust: "public" }),
      hasConnectionKind("unreachable"),
    );
  });
});

describe("tlsOptionsFor", () => {
  const named = { address: "203.0.113.9", servername: "db.example.com" };
  const literal = { address: "203.0.113.9", servername: null };

  const ca = "-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----";

  test("verify-full verifies the host name (sent as SNI) or the IP literal", () => {
    assert.deepEqual(tlsOptionsFor("verify-full", named, null, "public", false), {
      rejectUnauthorized: true,
      servername: "db.example.com",
    });
    assert.deepEqual(tlsOptionsFor("verify-full", literal, null, "public", false), {
      host: "203.0.113.9",
      rejectUnauthorized: true,
    });
  });

  test("a CA replaces the system store, for a host name and an IP literal alike", () => {
    assert.deepEqual(tlsOptionsFor("verify-full", named, ca, "public", false), {
      ca,
      rejectUnauthorized: true,
      servername: "db.example.com",
    });
    assert.deepEqual(tlsOptionsFor("verify-full", literal, ca, "public", true), {
      ca,
      host: "203.0.113.9",
      rejectUnauthorized: true,
    });
  });

  test("disable is plaintext, refused in production but to the deployment's own host", () => {
    for (const trust of ["public", "private", "deployment"] as const) {
      assert.equal(tlsOptionsFor("disable", named, null, trust, false), false, trust);
    }
    for (const trust of ["public", "private"] as const) {
      assert.throws(
        () => tlsOptionsFor("disable", named, null, trust, true),
        hasConnectionKind("tls"),
        trust,
      );
    }
    assert.equal(tlsOptionsFor("disable", named, null, "deployment", true), false);
  });
});

describe("classifyConnectionError", () => {
  test("maps network and TLS codes to kinds with fixed messages", () => {
    const cases = [
      ["ECONNREFUSED", "unreachable"],
      ["ENOTFOUND", "unreachable"],
      ["EHOSTUNREACH", "unreachable"],
      ["CONNECT_TIMEOUT", "timeout"],
      ["ETIMEDOUT", "timeout"],
      ["DEPTH_ZERO_SELF_SIGNED_CERT", "tls"],
      ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
      ["SOMETHING_ELSE", "unknown"],
    ] as const;
    for (const [code, kind] of cases) {
      const classified = classifyConnectionError(withCode(code));
      assert.equal(classified.kind, kind, code);
      assert.doesNotMatch(classified.message, new RegExp(code, "u"));
    }
  });

  test("a TLS handshake reset (server without SSL) is a TLS problem, a plain reset is not", () => {
    const handshake = Object.assign(
      new Error("Client network socket disconnected before secure TLS connection was established"),
      { code: "ECONNRESET" },
    );
    assert.equal(classifyConnectionError(handshake).kind, "tls");
    assert.equal(classifyConnectionError(withCode("ECONNRESET")).kind, "unreachable");
  });

  test("keeps the kind of an error we raised ourselves", () => {
    const blocked = classifyConnectionError(
      Object.assign(new DataSourceError("connection", "nope", { connectionKind: "blocked_host" })),
    );
    assert.deepEqual(blocked, { kind: "blocked_host", message: "nope" });
  });

  test("never leaks raw error text", () => {
    const classified = classifyConnectionError(new Error("password=hunter2 host=10.0.0.5"));
    assert.equal(classified.kind, "unknown");
    assert.doesNotMatch(classified.message, /hunter2|10\.0\.0\.5/u);
  });

  test("tells connection failures from query errors", () => {
    assert.equal(isConnectionFailure(withCode("ECONNRESET")), true);
    assert.equal(isConnectionFailure(withCode("57014")), false);
    assert.equal(isConnectionFailure(new Error("plain")), false);
  });
});
