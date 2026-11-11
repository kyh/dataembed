// Who may change whose role, remove whom and leave. The members read and the team writes ask the
// same function, so what the page offers is exactly what the write takes. The read gives the
// router's refusal of the call's credential first (a narrower key's scope), as the write gets it.
import type { Access } from "@repo/contract/access";
import { roleReaches } from "@repo/contract/access";
import type {
  MemberRole,
  Permit,
  WorkspaceMember,
} from "@repo/contract/workspace/workspace-schema";
import { MEMBER_ROLES } from "@repo/contract/workspace/workspace-schema";

import type { ProcedureCaller } from "../workspace/procedure-access";
import { accessRefusal, ADMINS_ONLY, procedureAccess } from "../workspace/procedure-access";
import type { Refusal } from "./errors";
import { refusalError } from "./errors";

export interface Seat {
  role: MemberRole;
  userId: string;
}

export interface Team {
  owners: number;
  viewer: Seat;
}

export type TeamChange =
  | { kind: "changeRole"; target: Seat; to: MemberRole }
  | { kind: "leave" }
  | { kind: "remove"; target: Seat };

type SeatChange = Exclude<TeamChange, { kind: "leave" }>["kind"];

const SELF = {
  changeRole: "Nobody changes their own role: another owner or admin does.",
  remove: "Nobody removes themselves: leave the workspace instead.",
} satisfies Record<SeatChange, string>;

const OWNERS = {
  changeRole: "Only an owner gives or takes the owner role.",
  remove: "Only an owner removes an owner.",
} satisfies Record<SeatChange, string>;

const ONLY_OWNER =
  "You're the workspace's only owner. Make someone else an owner before you leave, or delete the workspace in Settings → General.";

const refusedTo = (reason: string): Refusal => ({ code: "FORBIDDEN", reason });

/** Null when allowed now. Role, then self, then owners: the reason is the real blocker. */
export const teamRefusal = (team: Team, change: TeamChange): Refusal | null => {
  switch (change.kind) {
    case "changeRole":
    case "remove": {
      if (!roleReaches(team.viewer.role, "admin")) {
        return refusedTo(ADMINS_ONLY);
      }
      if (change.target.userId === team.viewer.userId) {
        return refusedTo(SELF[change.kind]);
      }
      const touchesOwner =
        change.target.role === "owner" || (change.kind === "changeRole" && change.to === "owner");
      return touchesOwner && team.viewer.role !== "owner" ? refusedTo(OWNERS[change.kind]) : null;
    }
    case "leave": {
      return team.viewer.role === "owner" && team.owners <= 1
        ? { code: "BAD_REQUEST", reason: ONLY_OWNER }
        : null;
    }
    default: {
      return change satisfies never;
    }
  }
};

/** Under the team lock: the same codes and messages the read gives as reasons. */
export const assertTeamChange = (team: Team, change: TeamChange) => {
  const refusal = teamRefusal(team, change);
  if (refusal !== null) {
    throw refusalError(refusal);
  }
};

/** Each change's refusal of the call's credential by the router, or null. */
export type CredentialRefusals = Readonly<Record<TeamChange["kind"], string | null>>;

const CHANGE_ACCESS = {
  changeRole: procedureAccess("workspace", "updateMemberRole"),
  leave: procedureAccess("workspace", "leave"),
  remove: procedureAccess("workspace", "removeMember"),
} satisfies Record<TeamChange["kind"], Access>;

export const credentialRefusals = (caller: ProcedureCaller): CredentialRefusals => ({
  changeRole: accessRefusal(caller, CHANGE_ACCESS.changeRole),
  leave: accessRefusal(caller, CHANGE_ACCESS.leave),
  remove: accessRefusal(caller, CHANGE_ACCESS.remove),
});

const permitOf = (credential: string | null, refusal: Refusal | null): Permit => {
  const reason = credential ?? refusal?.reason ?? null;
  return reason === null ? { allowed: true } : { allowed: false, reason };
};

/** A role picker is offered only where giving their own role back would be taken. */
export const actionsOn = (
  team: Team,
  target: Seat,
  refused: CredentialRefusals,
): Pick<WorkspaceMember, "changeRole" | "remove"> => {
  const own =
    refused.changeRole ??
    teamRefusal(team, { kind: "changeRole", target, to: target.role })?.reason ??
    null;
  return {
    changeRole:
      own === null
        ? {
            allowed: true,
            roles: MEMBER_ROLES.filter(
              (to) => teamRefusal(team, { kind: "changeRole", target, to }) === null,
            ),
          }
        : { allowed: false, reason: own },
    remove: permitOf(refused.remove, teamRefusal(team, { kind: "remove", target })),
  };
};

export const leavePermission = (team: Team, refused: CredentialRefusals): Permit =>
  permitOf(refused.leave, teamRefusal(team, { kind: "leave" }));
