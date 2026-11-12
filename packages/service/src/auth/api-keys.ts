// A workspace's API keys are better-auth's api-key plugin's, owned by the workspace, on an instance
// of its own, never mounted: keys are made, listed and revoked only through `apiKeys.*`
// (`api-keys/api-keys.ts`), which hold a key to its creator's ceiling and its issuer's lineage, so
// nothing serves the plugin's endpoints. Same database and secret as people's instance (`auth.ts`),
// which the key code would otherwise import in a cycle.
import { apiKey } from "@better-auth/api-key";
import { db } from "@repo/db/drizzle-client";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

import { startBackground } from "../background";
import { APP_URL } from "./app-url";

export const API_KEY_PREFIX = "de_";
/** What a key's list entry shows of it: the prefix and four characters. */
const SHOWN_CHARACTERS = API_KEY_PREFIX.length + 4;

const API_KEY_ACTIONS = ["create", "read", "update", "delete"] as const;

// The plugin asks the organization plugin whether the person a key is made for may make it. Who may
// is the contract's to say (`apiKeys.create`), so every member's role allows it here.
const access = createAccessControl({ ...defaultStatements, apiKey: API_KEY_ACTIONS });

const createApiKeyAuth = () =>
  betterAuth({
    advanced: {
      backgroundTasks: {
        handler: (task) => {
          startBackground(async () => {
            await task;
          }, "api-key");
        },
      },
    },
    baseURL: APP_URL,
    database: drizzleAdapter(db, { provider: "pg" }),
    plugins: [
      organization({
        ac: access,
        roles: {
          admin: access.newRole({ ...adminAc.statements, apiKey: API_KEY_ACTIONS }),
          member: access.newRole({ ...memberAc.statements, apiKey: API_KEY_ACTIONS }),
          owner: access.newRole({ ...ownerAc.statements, apiKey: API_KEY_ACTIONS }),
        },
      }),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        // Its writes on a presented key (the last request, deleting an expired key) don't hold
        // the call.
        deferUpdates: true,
        enableSessionForAPIKeys: false,
        // A key made with a key expires no later, which can be within the day.
        keyExpiration: { minExpiresIn: 0 },
        // A credential's requests are limited where they're served (`RATE_LIMITS.credential`).
        rateLimit: { enabled: false },
        references: "organization",
        startingCharactersConfig: { charactersLength: SHOWN_CHARACTERS },
      }),
    ],
  });

let made: ReturnType<typeof createApiKeyAuth> | null = null;

export const apiKeyAuth = () => {
  made ??= createApiKeyAuth();
  return made;
};
