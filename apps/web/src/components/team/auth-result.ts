/**
 * better-auth's client answers `{ data, error }` instead of throwing. The team pages turn an error
 * into a thrown `Error` (so react-query's `onError` and toasts show its message), with plainer
 * words for the refusals people actually run into.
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

/** Server error codes worth rewording; anything else shows the server's own message. */
const FRIENDLY_MESSAGES = new Map<string, string>([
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
]);

const TOO_MANY_REQUESTS = 429;

/** What to tell the person about a failed better-auth call. */
export const authErrorMessage = (error: AuthClientError, fallback: string): string => {
  const friendly = error.code === undefined ? undefined : FRIENDLY_MESSAGES.get(error.code);
  if (friendly !== undefined) {
    return friendly;
  }
  if (error.status === TOO_MANY_REQUESTS) {
    return "Too many attempts. Wait a minute and try again.";
  }
  return error.message?.trim() || fallback;
};

/** The answer's data, or a thrown `Error` carrying `authErrorMessage`. */
export const authResult = <TData>(result: AuthClientResult<TData>, fallback: string): TData => {
  if (result.error) {
    throw new Error(authErrorMessage(result.error, fallback));
  }
  return result.data;
};

const SLUG_TAKEN_CODES: ReadonlySet<string> = new Set([
  "ORGANIZATION_ALREADY_EXISTS",
  "ORGANIZATION_SLUG_ALREADY_TAKEN",
]);

/** True when creating a workspace failed only because another one already has its slug. */
export const isSlugTaken = (error: AuthClientError): boolean =>
  (error.code !== undefined && SLUG_TAKEN_CODES.has(error.code)) ||
  /slug|already (?:exists|taken)/iu.test(error.message ?? "");
