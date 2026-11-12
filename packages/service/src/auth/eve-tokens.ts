// The app's tokens for its eve agent (`agent/eve-token.ts`), signed and checked by better-auth's jwt
// plugin on an instance of its own, never mounted: people's instance (`auth.ts`) serves no `/token`,
// `/jwks` or `set-auth-jwt`, and the agent seam it retires sessions through imports this without
// a cycle. Same database and secret, so its keys are the `jwks` rows.
import { db } from "@repo/db/drizzle-client";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { jwt } from "better-auth/plugins";

import { APP_URL } from "./app-url";

const createEveTokenAuth = () =>
  betterAuth({
    baseURL: APP_URL,
    database: drizzleAdapter(db, { provider: "pg" }),
    plugins: [jwt({ jwt: { audience: "dataembed-eve", issuer: "dataembed" } })],
  });

let made: ReturnType<typeof createEveTokenAuth> | null = null;

export const eveTokenAuth = () => {
  made ??= createEveTokenAuth();
  return made;
};
