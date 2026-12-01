import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { MemberRole } from "@repo/contract/member/member-schema";
import { MEMBER_ROLES } from "@repo/contract/member/member-schema";

import { hasCode } from "../testing/errors.ts";
import { ADMINS_ONLY } from "../workspace/procedure-access.ts";
import type { CredentialRefusals, Member, MemberChange, Roster } from "./member-rules.ts";
import {
  actionsOn,
  assertMemberChange,
  leavePermission,
  memberChangeRefusal,
} from "./member-rules.ts";

const VIEWER = "viewer";

const rosterOf = (role: MemberRole, owners: number) => ({
  owners,
  viewer: { role, userId: VIEWER },
});

const member = (role: MemberRole, userId = "someone") => ({ role, userId });

const reasonOf = (roster: Roster, change: MemberChange) =>
  memberChangeRefusal(roster, change)?.reason ?? null;

const NONE_REFUSED: CredentialRefusals = { changeRole: null, leave: null, remove: null };

const changesFor = (target: Member) =>
  [
    { kind: "leave" },
    { kind: "remove", target },
    ...MEMBER_ROLES.map((to) => ({ kind: "changeRole", target, to }) satisfies MemberChange),
  ] satisfies MemberChange[];

describe("member rules", () => {
  test("a member changes nobody's role and removes nobody: the role is the blocker", () => {
    const roster = rosterOf("member", 1);

    for (const target of [member("owner"), member("member"), member("member", VIEWER)]) {
      assert.equal(reasonOf(roster, { kind: "remove", target }), ADMINS_ONLY);
      assert.equal(reasonOf(roster, { kind: "changeRole", target, to: "admin" }), ADMINS_ONLY);
    }
  });

  test("an admin manages admins and members, never an owner or the owner role", () => {
    const roster = rosterOf("admin", 1);
    assert.equal(
      reasonOf(roster, { kind: "changeRole", target: member("member"), to: "admin" }),
      null,
    );
    assert.equal(reasonOf(roster, { kind: "remove", target: member("admin") }), null);
    assert.equal(
      reasonOf(roster, { kind: "changeRole", target: member("member"), to: "owner" }),
      "Only an owner gives or takes the owner role.",
    );
    assert.equal(
      reasonOf(roster, { kind: "remove", target: member("owner") }),
      "Only an owner removes an owner.",
    );
  });

  test("nobody changes their own role or removes themselves", () => {
    const roster = rosterOf("owner", 2);
    const self = member("owner", VIEWER);
    assert.equal(
      reasonOf(roster, { kind: "changeRole", target: self, to: "admin" }),
      "Nobody changes their own role: another owner or admin does.",
    );
    assert.equal(
      reasonOf(roster, { kind: "remove", target: self }),
      "Nobody removes themselves: leave the workspace instead.",
    );
  });

  test("only the last owner can't leave, and is told how to", () => {
    assert.deepEqual(leavePermission(rosterOf("owner", 2), NONE_REFUSED), { allowed: true });
    assert.deepEqual(leavePermission(rosterOf("member", 1), NONE_REFUSED), { allowed: true });
    const lastOwner = leavePermission(rosterOf("owner", 1), NONE_REFUSED);
    assert.equal(lastOwner.allowed, false);
    assert.match(lastOwner.allowed ? "" : lastOwner.reason, /only owner/u);
    assert.equal(memberChangeRefusal(rosterOf("owner", 1), { kind: "leave" })?.code, "BAD_REQUEST");
  });

  test("the role picker offers what the write takes, theirs included, strongest first", () => {
    assert.deepEqual(actionsOn(rosterOf("owner", 1), member("member"), NONE_REFUSED).changeRole, {
      allowed: true,
      roles: ["owner", "admin", "member", "viewer"],
    });
    assert.deepEqual(actionsOn(rosterOf("admin", 1), member("admin"), NONE_REFUSED).changeRole, {
      allowed: true,
      roles: ["admin", "member", "viewer"],
    });
    assert.deepEqual(actionsOn(rosterOf("admin", 1), member("owner"), NONE_REFUSED), {
      changeRole: { allowed: false, reason: "Only an owner gives or takes the owner role." },
      remove: { allowed: false, reason: "Only an owner removes an owner." },
    });
  });

  test("what a read allows, the write takes; what it refuses, the write throws with its reason", () => {
    for (const viewerRole of MEMBER_ROLES) {
      for (const owners of [1, 2]) {
        const roster = rosterOf(viewerRole, owners);

        for (const target of MEMBER_ROLES.flatMap((role) => [member(role), member(role, VIEWER)])) {
          const actions = actionsOn(roster, target, NONE_REFUSED);
          const remove = memberChangeRefusal(roster, { kind: "remove", target });
          assert.deepEqual(
            actions.remove,
            remove === null ? { allowed: true } : { allowed: false, reason: remove.reason },
          );

          for (const change of changesFor(target)) {
            const refusal = memberChangeRefusal(roster, change);

            if (refusal === null) {
              assert.doesNotThrow(() => {
                assertMemberChange(roster, change);
              });
            } else {
              assert.throws(
                () => {
                  assertMemberChange(roster, change);
                },
                hasCode(refusal.code, refusal.reason),
              );
            }

            if (change.kind === "changeRole" && actions.changeRole.allowed) {
              assert.equal(actions.changeRole.roles.includes(change.to), refusal === null);
            }
          }
        }
      }
    }
  });

  test("the credential's refusal goes first: what the router refuses is never offered", () => {
    const refused: CredentialRefusals = {
      changeRole: "No admin.",
      leave: "No write.",
      remove: "No admin.",
    };

    assert.deepEqual(actionsOn(rosterOf("owner", 2), member("member"), refused), {
      changeRole: { allowed: false, reason: "No admin." },
      remove: { allowed: false, reason: "No admin." },
    });
    assert.deepEqual(leavePermission(rosterOf("owner", 1), refused), {
      allowed: false,
      reason: "No write.",
    });
  });

  test("no change the rules allow leaves a workspace without an owner", () => {
    const rosters: MemberRole[][] = MEMBER_ROLES.flatMap((first) =>
      MEMBER_ROLES.flatMap((second) => MEMBER_ROLES.map((third) => [first, second, third])),
    ).filter((roles) => roles.includes("owner"));

    for (const roles of rosters) {
      const members = roles.map((role, index) => member(role, `member-${index}`));
      const owners = roles.filter((role) => role === "owner").length;

      for (const viewer of members) {
        const roster: Roster = { owners, viewer };

        for (const target of members) {
          for (const change of changesFor(target)) {
            if (memberChangeRefusal(roster, change) !== null) {
              continue;
            }

            const leaving = change.kind === "leave" ? viewer : target;

            const remaining = members.flatMap((each) => {
              if (each !== leaving) {
                return [each.role];
              }

              return change.kind === "changeRole" ? [change.to] : [];
            });

            assert.ok(
              remaining.includes("owner"),
              `${viewer.role} ${change.kind} on ${target.role} in [${roles.join(", ")}]`,
            );
          }
        }
      }
    }
  });
});
