/**
 * STUB — the API-key service replaces these handlers (token minting and hashing already live in
 * `api-keys/api-key-auth.ts`: `generateApiKey`). Managing keys: people only.
 */
import { os, requireWorkspace } from "../orpc";
import { notImplemented } from "./not-implemented";

const person = os.apiKeys.use(requireWorkspace("session"));

export const apiKeysRouter = {
  create: person.create.handler(notImplemented),
  list: person.list.handler(notImplemented),
  revoke: person.revoke.handler(notImplemented),
};
