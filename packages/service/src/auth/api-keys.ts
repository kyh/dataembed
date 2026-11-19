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
const SHOWN_CHARACTERS = API_KEY_PREFIX.length + 4;

const API_KEY_ACTIONS = ["create", "read", "update", "delete"] as const;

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
        deferUpdates: true,
        enableSessionForAPIKeys: false,
        keyExpiration: { minExpiresIn: 0 },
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
