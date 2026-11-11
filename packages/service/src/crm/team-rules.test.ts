// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { MEMBER_ROLES } from "@repo/contract/workspace/workspace-schema";

import { hasCode } from "../testing/errors";
import { ADMINS_ONLY } from "../workspace/procedure-access";
import type { CredentialRefusals, Seat, Team, TeamChange } from "./team-rules";
import { actionsOn, assertTeamChange, leavePermission, teamRefusal } from "./team-rules";

const VIEWER = "viewer";

const teamOf = (role: MemberRole, owners: number): Team => ({
  owners,
  viewer: { role, userId: VIEWER },
});

const seat = (role: MemberRole, userId = "someone"): Seat => ({ role, userId });

const reasonOf = (team: Team, change: TeamChange) => teamRefusal(team, change)?.reason ?? null;

const NONE_REFUSED: CredentialRefusals = { changeRole: null, leave: null, remove: null };

/** Every change a viewer could ask for against one other seat and their own. */
const changesFor = (target: Seat): TeamChange[] => [
  { kind: "leave" },
  { kind: "remove", target },
  ...MEMBER_ROLES.map((to): TeamChange => ({ kind: "changeRole", target, to })),
];

describe("team rules", () => {
  test("a member changes nobody's role and removes nobody: the role is the blocker", () => {
    const team = teamOf("member", 1);
    for (const target of [seat("owner"), seat("member"), seat("member", VIEWER)]) {
      assert.equal(reasonOf(team, { kind: "remove", target }), ADMINS_ONLY);
      assert.equal(reasonOf(team, { kind: "changeRole", target, to: "admin" }), ADMINS_ONLY);
    }
  });

  test("an admin manages admins and members, never an owner or the owner role", () => {
    const team = teamOf("admin", 1);
    assert.equal(reasonOf(team, { kind: "changeRole", target: seat("member"), to: "admin" }), null);
    assert.equal(reasonOf(team, { kind: "remove", target: seat("admin") }), null);
    assert.equal(
      reasonOf(team, { kind: "changeRole", target: seat("member"), to: "owner" }),
      "Only an owner gives or takes the owner role.",
    );
    assert.equal(
      reasonOf(team, { kind: "remove", target: seat("owner") }),
      "Only an owner removes an owner.",
    );
  });

  test("nobody changes their own role or removes themselves", () => {
    const team = teamOf("owner", 2);
    const self = seat("owner", VIEWER);
    assert.equal(
      reasonOf(team, { kind: "changeRole", target: self, to: "admin" }),
      "Nobody changes their own role: another owner or admin does.",
    );
    assert.equal(
      reasonOf(team, { kind: "remove", target: self }),
      "Nobody removes themselves: leave the workspace instead.",
    );
  });

  test("only the last owner can't leave, and is told how to", () => {
    assert.deepEqual(leavePermission(teamOf("owner", 2), NONE_REFUSED), { allowed: true });
    assert.deepEqual(leavePermission(teamOf("member", 1), NONE_REFUSED), { allowed: true });
    const lastOwner = leavePermission(teamOf("owner", 1), NONE_REFUSED);
    assert.equal(lastOwner.allowed, false);
    assert.match(lastOwner.allowed ? "" : lastOwner.reason, /only owner/u);
    assert.equal(teamRefusal(teamOf("owner", 1), { kind: "leave" })?.code, "BAD_REQUEST");
  });

  test("the role picker offers what the write takes, theirs included, strongest first", () => {
    assert.deepEqual(actionsOn(teamOf("owner", 1), seat("member"), NONE_REFUSED).changeRole, {
      allowed: true,
      roles: ["owner", "admin", "member"],
    });
    assert.deepEqual(actionsOn(teamOf("admin", 1), seat("admin"), NONE_REFUSED).changeRole, {
      allowed: true,
      roles: ["admin", "member"],
    });
    assert.deepEqual(actionsOn(teamOf("admin", 1), seat("owner"), NONE_REFUSED), {
      changeRole: { allowed: false, reason: "Only an owner gives or takes the owner role." },
      remove: { allowed: false, reason: "Only an owner removes an owner." },
    });
  });

  test("what a read allows, the write takes; what it refuses, the write throws with its reason", () => {
    for (const viewerRole of MEMBER_ROLES) {
      for (const owners of [1, 2]) {
        const team = teamOf(viewerRole, owners);
        for (const target of MEMBER_ROLES.flatMap((role) => [seat(role), seat(role, VIEWER)])) {
          const actions = actionsOn(team, target, NONE_REFUSED);
          const remove = teamRefusal(team, { kind: "remove", target });
          assert.deepEqual(
            actions.remove,
            remove === null ? { allowed: true } : { allowed: false, reason: remove.reason },
          );
          for (const change of changesFor(target)) {
            const refusal = teamRefusal(team, change);
            if (refusal === null) {
              assert.doesNotThrow(() => assertTeamChange(team, change));
            } else {
              assert.throws(
                () => assertTeamChange(team, change),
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
    assert.deepEqual(actionsOn(teamOf("owner", 2), seat("member"), refused), {
      changeRole: { allowed: false, reason: "No admin." },
      remove: { allowed: false, reason: "No admin." },
    });
    assert.deepEqual(leavePermission(teamOf("owner", 1), refused), {
      allowed: false,
      reason: "No write.",
    });
  });

  test("no change the rules allow leaves a workspace without an owner", () => {
    const rosters: MemberRole[][] = MEMBER_ROLES.flatMap((first) =>
      MEMBER_ROLES.flatMap((second) => MEMBER_ROLES.map((third) => [first, second, third])),
    ).filter((roles) => roles.includes("owner"));
    for (const roles of rosters) {
      const seats = roles.map((role, index) => seat(role, `seat-${index}`));
      const owners = roles.filter((role) => role === "owner").length;
      for (const viewer of seats) {
        const team: Team = { owners, viewer };
        for (const target of seats) {
          for (const change of changesFor(target)) {
            if (teamRefusal(team, change) !== null) {
              continue;
            }
            const leaving = change.kind === "leave" ? viewer : target;
            const remaining = seats.flatMap((each): MemberRole[] => {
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
