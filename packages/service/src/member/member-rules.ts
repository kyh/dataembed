import type { Access } from "@repo/contract/access";
import { roleReaches } from "@repo/contract/access";
import type { MemberRole, Permit, WorkspaceMember } from "@repo/contract/member/member-schema";
import { MEMBER_ROLES } from "@repo/contract/member/member-schema";

import type { Refusal } from "../errors.ts";
import { refusalError } from "../errors.ts";
import type { ProcedureCaller } from "../workspace/procedure-access.ts";
import { accessRefusal, ADMINS_ONLY, procedureAccess } from "../workspace/procedure-access.ts";

export interface Member {
  role: MemberRole;
  userId: string;
}

export interface Roster {
  owners: number;
  viewer: Member;
}

export type MemberChange =
  | { kind: "changeRole"; target: Member; to: MemberRole }
  | { kind: "leave" }
  | { kind: "remove"; target: Member };

type TargetedChange = Exclude<MemberChange, { kind: "leave" }>["kind"];

const SELF = {
  changeRole: "Nobody changes their own role: another owner or admin does.",
  remove: "Nobody removes themselves: leave the workspace instead.",
} satisfies Record<TargetedChange, string>;

const OWNERS = {
  changeRole: "Only an owner gives or takes the owner role.",
  remove: "Only an owner removes an owner.",
} satisfies Record<TargetedChange, string>;

const ONLY_OWNER =
  "You're the workspace's only owner. Make someone else an owner before you leave, or delete the workspace in Settings → General.";

const refusedTo = (reason: string) => ({ code: "FORBIDDEN", reason }) satisfies Refusal;

/** Null when allowed now. Role, then self, then owners: the reason is the real blocker. */
export const memberChangeRefusal = (roster: Roster, change: MemberChange) => {
  switch (change.kind) {
    case "changeRole":
    case "remove": {
      if (!roleReaches(roster.viewer.role, "admin")) {
        return refusedTo(ADMINS_ONLY);
      }

      if (change.target.userId === roster.viewer.userId) {
        return refusedTo(SELF[change.kind]);
      }

      const touchesOwner =
        change.target.role === "owner" || (change.kind === "changeRole" && change.to === "owner");

      return touchesOwner && roster.viewer.role !== "owner" ? refusedTo(OWNERS[change.kind]) : null;
    }

    case "leave": {
      return (
        roster.viewer.role === "owner" && roster.owners <= 1
          ? { code: "BAD_REQUEST", reason: ONLY_OWNER }
          : null
      ) satisfies Refusal | null;
    }

    default: {
      return change satisfies never;
    }
  }
};

/** Under the workspace lock: the same codes and messages the read gives as reasons. */
export const assertMemberChange = (roster: Roster, change: MemberChange) => {
  const refusal = memberChangeRefusal(roster, change);

  if (refusal !== null) {
    throw refusalError(refusal);
  }
};

/** Each change's refusal of the call's credential by the router, or null. */
export type CredentialRefusals = Readonly<Record<MemberChange["kind"], string | null>>;

const CHANGE_ACCESS = {
  changeRole: procedureAccess("members", "setRole"),
  leave: procedureAccess("workspaces", "leave"),
  remove: procedureAccess("members", "remove"),
} satisfies Record<MemberChange["kind"], Access>;

export const credentialRefusals = (caller: ProcedureCaller) => ({
  changeRole: accessRefusal(caller, CHANGE_ACCESS.changeRole),
  leave: accessRefusal(caller, CHANGE_ACCESS.leave),
  remove: accessRefusal(caller, CHANGE_ACCESS.remove),
});

const permitOf = (credential: string | null, refusal: Refusal | null) => {
  const reason = credential ?? refusal?.reason ?? null;

  return (reason === null ? { allowed: true } : { allowed: false, reason }) satisfies Permit;
};

/** A role picker is offered only where giving their own role back would be taken. */
export const actionsOn = (roster: Roster, target: Member, refused: CredentialRefusals) => {
  const own =
    refused.changeRole ??
    memberChangeRefusal(roster, { kind: "changeRole", target, to: target.role })?.reason ??
    null;

  return {
    changeRole:
      own === null
        ? {
            allowed: true,
            roles: MEMBER_ROLES.filter(
              (to) => memberChangeRefusal(roster, { kind: "changeRole", target, to }) === null,
            ),
          }
        : { allowed: false, reason: own },
    remove: permitOf(refused.remove, memberChangeRefusal(roster, { kind: "remove", target })),
  } satisfies Pick<WorkspaceMember, "changeRole" | "remove">;
};

export const leavePermission = (roster: Roster, refused: CredentialRefusals) =>
  permitOf(refused.leave, memberChangeRefusal(roster, { kind: "leave" }));
