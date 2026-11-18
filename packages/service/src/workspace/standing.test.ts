import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import type { Delegation, Standing } from "./standing";
import { grantorStanding } from "./standing";

const DELEGATIONS: readonly Delegation[] = ["agent", "api_key", "oauth"];

const LEFT: Record<Delegation, string> = {
  agent: "The person this agent session acts for is no longer a member of this workspace.",
  api_key: "This API key's creator left the workspace. Create a new key.",
  oauth:
    "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
};

const ADA = { name: "Ada", role: "member", userId: "u-ada" };

const left = (delegation: Delegation) =>
  ({ kind: "left", message: LEFT[delegation] }) satisfies Standing;

const ada = (role: MemberRole) =>
  ({
    kind: "member",
    name: "Ada",
    role,
    userId: "u-ada",
  }) satisfies Standing;

describe("grantorStanding", () => {
  for (const delegation of DELEGATIONS) {
    const standing = (row?: Parameters<typeof grantorStanding>[1]) =>
      grantorStanding(delegation, row);

    test(`${delegation}: a member acts with their strongest role`, () => {
      assert.deepEqual(standing(ADA), ada("member"));
      assert.deepEqual(standing({ ...ADA, role: "member,admin" }), ada("admin"));
    });

    test(`${delegation}: no grantor, membership or person is left`, () => {
      assert.deepEqual(standing(), left(delegation));
      assert.deepEqual(standing({ ...ADA, role: null }), left(delegation));
      assert.deepEqual(standing({ ...ADA, name: null, userId: null }), left(delegation));
    });
  }
});
