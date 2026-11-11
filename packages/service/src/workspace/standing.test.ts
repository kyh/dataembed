import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import type { Delegation, Standing } from "./standing";
import { grantorStanding } from "./standing";

const NOW = new Date("2026-11-10T09:00:00.000Z");
const LATER = new Date("2026-11-12T09:00:00.000Z");
const EARLIER = new Date("2026-11-08T09:00:00.000Z");

const DELEGATIONS: readonly Delegation[] = ["agent", "api_key", "oauth"];

const LEFT: Record<Delegation, string> = {
  agent: "The person this agent session acts for is no longer a member of this workspace.",
  api_key: "This API key's creator left the workspace. Create a new key.",
  oauth:
    "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
};

const SUSPENDED: Record<Delegation, string> = {
  agent: "The person this agent session acts for is suspended.",
  api_key: "This API key's creator is suspended.",
  oauth: "The person who connected this app is suspended.",
};

const SUSPENDED_UNTIL: Record<Delegation, string> = {
  agent: "The person this agent session acts for is suspended until 2026-11-12T09:00:00.000Z.",
  api_key: "This API key's creator is suspended until 2026-11-12T09:00:00.000Z.",
  oauth: "The person who connected this app is suspended until 2026-11-12T09:00:00.000Z.",
};

const ADA = { banExpires: null, banned: false, name: "Ada", role: "member", userId: "u-ada" };

const left = (delegation: Delegation): Standing => ({ kind: "left", message: LEFT[delegation] });

const ada = (role: MemberRole): Standing => ({
  kind: "member",
  name: "Ada",
  role,
  userId: "u-ada",
});

describe("grantorStanding", () => {
  for (const delegation of DELEGATIONS) {
    const standing = (row?: Parameters<typeof grantorStanding>[1]) =>
      grantorStanding(delegation, row, NOW);

    test(`${delegation}: a member acts with their strongest role`, () => {
      assert.deepEqual(standing(ADA), ada("member"));
      assert.deepEqual(standing({ ...ADA, role: "member,admin" }), ada("admin"));
    });

    test(`${delegation}: no grantor, membership or person is left`, () => {
      assert.deepEqual(standing(), left(delegation));
      assert.deepEqual(standing({ ...ADA, role: null }), left(delegation));
      assert.deepEqual(standing({ ...ADA, name: null, userId: null }), left(delegation));
    });

    test(`${delegation}: leaving outranks a ban`, () => {
      assert.deepEqual(standing({ ...ADA, banned: true, role: null }), left(delegation));
    });

    test(`${delegation}: a ban suspends until its end`, () => {
      assert.deepEqual(standing({ ...ADA, banned: true }), {
        kind: "suspended",
        message: SUSPENDED[delegation],
        until: null,
      });
      assert.deepEqual(standing({ ...ADA, banExpires: LATER, banned: true }), {
        kind: "suspended",
        message: SUSPENDED_UNTIL[delegation],
        until: LATER,
      });
    });

    test(`${delegation}: an ended, lifted or unset ban is no suspension`, () => {
      assert.deepEqual(standing({ ...ADA, banExpires: NOW, banned: true }), ada("member"));
      assert.deepEqual(standing({ ...ADA, banExpires: EARLIER, banned: true }), ada("member"));
      assert.deepEqual(standing({ ...ADA, banExpires: LATER, banned: false }), ada("member"));
      assert.deepEqual(standing({ ...ADA, banned: null }), ada("member"));
    });
  }
});
