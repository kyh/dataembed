import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { CredentialKind } from "@repo/contract/access";
import { CREDENTIAL_KINDS } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";

import type { Standing } from "./standing.ts";
import { grantorStanding } from "./standing.ts";

const LEFT: Record<CredentialKind, string> = {
  agent_session: "The person this agent session acts for is no longer a member of this workspace.",
  api_key: "This API key's creator left the workspace. Create a new key.",
  connected_app:
    "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
};

const ADA = { name: "Ada", role: "member" as const, userId: "u-ada" };

const left = (credential: CredentialKind) =>
  ({ kind: "left", message: LEFT[credential] }) satisfies Standing;

const ada = (role: MemberRole) =>
  ({
    kind: "member",
    name: "Ada",
    role,
    userId: "u-ada",
  }) satisfies Standing;

describe("grantorStanding", () => {
  for (const credential of CREDENTIAL_KINDS) {
    const standing = (row?: Parameters<typeof grantorStanding>[1]) =>
      grantorStanding(credential, row);

    test(`${credential}: a member acts with their role`, () => {
      assert.deepEqual(standing(ADA), ada("member"));
      assert.deepEqual(standing({ ...ADA, role: "admin" }), ada("admin"));
    });

    test(`${credential}: no grantor, membership or person is left`, () => {
      assert.deepEqual(standing(), left(credential));
      assert.deepEqual(standing({ ...ADA, role: null }), left(credential));
      assert.deepEqual(standing({ ...ADA, name: null, userId: null }), left(credential));
    });
  }
});
