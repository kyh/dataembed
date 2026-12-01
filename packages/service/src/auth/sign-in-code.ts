import { getAuth } from "./auth.ts";

/**
 * Mints a sign-in code for `email` straight into the database, so a script or a suite signs in
 * through the real email-code endpoint without reading an inbox.
 */
export const mintSignInCode = async (email: string) =>
  await getAuth().api.createVerificationOTP({ body: { email, type: "sign-in" } });
