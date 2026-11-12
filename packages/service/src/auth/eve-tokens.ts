// The jwt plugin signs only the app's tokens for its eve agent (`agent/eve-token.ts`). Its routes
// for people are off (`/token`, `/jwks`, the `set-auth-jwt` header): no browser holds one, and
// eve verifies through this same instance, never a published key set.
import { jwt } from "better-auth/plugins";

export const eveTokenPlugin = () =>
  jwt({
    disableSettingJwtHeader: true,
    jwt: { audience: "dataembed-eve", issuer: "dataembed" },
  });

export const DISABLED_JWT_PATHS = ["/token", "/jwks"];
