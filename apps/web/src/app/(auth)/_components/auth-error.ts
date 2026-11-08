import type { SearchParamValue } from "./next-path";
import { firstSearchParam } from "./next-path";

/** What a code looks like: better-auth's (`state_mismatch`) and ours (`SIGN_UP_NOT_APPROVED`). */
const CODE_PATTERN = /^\w{1,64}$/u;

/**
 * The code better-auth sends a sign-in it couldn't finish back with (`?error=`, on the register
 * page: its `onAPIError.errorURL`), or null. It is URL data anyone can write, so only a code's
 * shape passes, and the page says what happened in its own words, never with text from the URL.
 */
export const authErrorCodeOf = (value: SearchParamValue): string | null => {
  const code = firstSearchParam(value);
  return code !== undefined && CODE_PATTERN.test(code) ? code : null;
};
