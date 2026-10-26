/**
 * better-auth's client answers `{ data, error }` instead of throwing. The team pages turn an error
 * into a thrown `AuthActionError` (so react-query's `onError` and toasts show its message), with
 * plainer words for the refusals people actually run into, and the status and code kept for the
 * callers that recover from a refusal.
 */

/** The error half of a better-auth client answer. */
export interface AuthClientError {
  code?: string | undefined;
  message?: string | undefined;
  status: number;
}

/** A better-auth client answer. */
export type AuthClientResult<TData> =
  | { data: TData; error: null }
  | { data: null; error: AuthClientError };

/**
 * better-auth's organization error codes the team pages can run into, in the app's words (a
 * workspace, never an "organization"). Anything else shows the server's own message.
 */
export const FRIENDLY_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", "They're already in this workspace."],
  [
    "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
    "They're already invited. Resend their invitation from the list instead.",
  ],
  [
    "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
    "This invitation was sent to another address. Sign in with that account to accept it.",
  ],
  [
    "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
    "You're the only owner. Make someone else an owner before you leave.",
  ],
  [
    "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
    "A workspace needs an owner. Make someone else an owner first.",
  ],
  // Who may do what.
  [
    "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION",
    "Only workspace admins can invite people.",
  ],
  ["YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE", "You can't invite someone with that role."],
  [
    "YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION",
    "Only workspace admins can revoke invitations.",
  ],
  ["YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER", "You can't change this member's role."],
  ["YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER", "You can't remove this member."],
  ["ONLY_OWNERS_CAN_REMOVE_AN_OWNER", "Only owners can remove an owner."],
  [
    "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION",
    "Only workspace admins can rename the workspace.",
  ],
  ["YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION", "Only the workspace's owners can delete it."],
  ["YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION", "You can't create workspaces."],
  ["YOU_ARE_NOT_ALLOWED_TO_ACCESS_THIS_ORGANIZATION", "You don't have access to this workspace."],
  // Limits.
  [
    "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
    "You're in as many workspaces as you can be. Leave or delete one first.",
  ],
  ["ORGANIZATION_MEMBERSHIP_LIMIT_REACHED", "This workspace has as many members as it can have."],
  [
    "INVITATION_LIMIT_REACHED",
    "This workspace has as many open invitations as it can have. Revoke one first.",
  ],
  // Gone in the meantime.
  ["INVITATION_NOT_FOUND", "That invitation no longer exists."],
  [
    "INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION",
    "Whoever sent this invitation has left the workspace, so it no longer works. Ask for a new one.",
  ],
  ["MEMBER_NOT_FOUND", "That member isn't in this workspace any more."],
  ["USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION", "You're no longer in this workspace."],
  ["YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION", "You're no longer in this workspace."],
  ["ORGANIZATION_NOT_FOUND", "That workspace no longer exists."],
  ["NO_ACTIVE_ORGANIZATION", "No workspace is open. Reload the page."],
]);

const TOO_MANY_REQUESTS = 429;

/** What to tell the person about a failed better-auth call. */
export const authErrorMessage = (error: AuthClientError, fallback: string): string => {
  const friendly = error.code === undefined ? undefined : FRIENDLY_MESSAGES.get(error.code);
  if (friendly !== undefined) {
    return friendly;
  }
  if (error.status === TOO_MANY_REQUESTS) {
    // Some limits run for an hour (creating workspaces), so no promise of when.
    return "Too many attempts. Try again later.";
  }
  return error.message?.trim() || fallback;
};

/** A refused better-auth call: `authErrorMessage` as its message, with the server's status and code. */
export class AuthActionError extends Error {
  override name = "AuthActionError";
  readonly code: string | undefined;
  readonly status: number;

  constructor(error: AuthClientError, fallback: string) {
    super(authErrorMessage(error, fallback));
    this.code = error.code;
    this.status = error.status;
  }
}

/** The answer's data, or a thrown `AuthActionError`. */
export const authResult = <TData>(result: AuthClientResult<TData>, fallback: string): TData => {
  if (result.error) {
    throw new AuthActionError(result.error, fallback);
  }
  return result.data;
};

/** better-auth's codes for a viewer who isn't (or is no longer) a member of the workspace named. */
const NOT_A_MEMBER_CODES: ReadonlySet<string> = new Set([
  "MEMBER_NOT_FOUND",
  "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION",
  "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION",
]);

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;

/**
 * True when a team change was refused because the viewer's standing changed under the page:
 * they were made a member, removed, or signed out. What the page offers them is then out of date.
 * (`MEMBER_NOT_FOUND` can also mean the member acted on is gone, which the page should show too.)
 */
export const isStandingRefusal = (error: Error): boolean =>
  error instanceof AuthActionError &&
  (error.status === UNAUTHORIZED ||
    error.status === FORBIDDEN ||
    (error.code !== undefined && NOT_A_MEMBER_CODES.has(error.code)));

/**
 * A team or workspace change's `onError`: a refusal because the viewer's standing changed under
 * the page (`isStandingRefusal`) runs `refresh`, which re-reads what the page offers them, so
 * controls they no longer have go away instead of failing again. Not awaited: the caller's own
 * `onError` (its toast) runs first, while the control that failed is still on the page.
 */
export const refreshAfterRefusal =
  (refresh: () => Promise<void>) =>
  (refusal: Error): void => {
    if (isStandingRefusal(refusal)) {
      void refresh();
    }
  };

const ONLY_OWNERS_CAN_REMOVE_AN_OWNER = "ONLY_OWNERS_CAN_REMOVE_AN_OWNER";

/**
 * A refused removal of someone else, as the members page should show it. A member made an owner
 * after the page loaded can't be removed by an admin: the server answers 403
 * `ONLY_OWNERS_CAN_REMOVE_AN_OWNER`, a standing refusal that re-reads the team. An older server
 * answers it with the refusal meant for the last owner leaving ("You're the only owner"), which
 * says the wrong thing about someone else: it reads as the same refusal.
 */
export const removalRefusal = (error: Error): Error =>
  error instanceof AuthActionError &&
  error.code === "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER"
    ? new AuthActionError(
        { code: ONLY_OWNERS_CAN_REMOVE_AN_OWNER, status: FORBIDDEN },
        "Only owners can remove an owner.",
      )
    : error;

/** True when the call was refused because the viewer isn't a member of that workspace any more. */
export const isNotAMemberRefusal = (error: Error): boolean =>
  error instanceof AuthActionError &&
  error.code !== undefined &&
  NOT_A_MEMBER_CODES.has(error.code);

const SLUG_TAKEN_CODES: ReadonlySet<string> = new Set([
  "ORGANIZATION_ALREADY_EXISTS",
  "ORGANIZATION_SLUG_ALREADY_TAKEN",
]);

/** True when creating a workspace failed only because another one already has its slug. */
export const isSlugTaken = (error: AuthClientError): boolean =>
  (error.code !== undefined && SLUG_TAKEN_CODES.has(error.code)) ||
  /slug|already (?:exists|taken)/iu.test(error.message ?? "");
