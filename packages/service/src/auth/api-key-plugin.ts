import { apiKey } from "@better-auth/api-key";
import { API_KEY_NAME_MAX_LENGTH } from "@repo/contract/api-key/api-key-schema";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

import { startBackground } from "../background.ts";
import { APP_URL } from "./app-url.ts";
import { advancedDatabase, apiKeySchema, authDatabase, workspaceSchema } from "./auth-schema.ts";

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
      database: advancedDatabase,
    },
    baseURL: APP_URL,
    database: authDatabase(),
    plugins: [
      organization({
        ac: access,
        roles: {
          admin: access.newRole({ ...adminAc.statements, apiKey: API_KEY_ACTIONS }),
          member: access.newRole({ ...memberAc.statements, apiKey: API_KEY_ACTIONS }),
          owner: access.newRole({ ...ownerAc.statements, apiKey: API_KEY_ACTIONS }),
          viewer: access.newRole({ ...memberAc.statements, apiKey: API_KEY_ACTIONS }),
        },
        schema: workspaceSchema,
      }),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        deferUpdates: true,
        enableSessionForAPIKeys: false,
        keyExpiration: { minExpiresIn: 0 },
        maximumNameLength: API_KEY_NAME_MAX_LENGTH,
        rateLimit: { enabled: false },
        references: "organization",
        schema: apiKeySchema,
        startingCharactersConfig: { charactersLength: SHOWN_CHARACTERS },
      }),
    ],
  });

let made: ReturnType<typeof createApiKeyAuth> | null = null;

export const apiKeyAuth = () => {
  made ??= createApiKeyAuth();

  return made;
};

/** The plugin's body names the workspace `organizationId`, whatever column it maps to. */
export const createWorkspaceApiKey = async ({
  expiresIn,
  name,
  userId,
  workspaceId,
}: {
  expiresIn?: number | null;
  name: string;
  userId: string;
  workspaceId: string;
}) =>
  await apiKeyAuth().api.createApiKey({
    body: { expiresIn, name, organizationId: workspaceId, userId },
  });
