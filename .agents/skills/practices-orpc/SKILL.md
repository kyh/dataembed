---
name: practices-orpc
description: How this repo does oRPC and the public docs each convention follows (the contract, handler, clients and retries). Use before changing the API contract, a router, the RPC route or an oRPC client, so the change follows the current upstream guide.
---

# oRPC practices

How this repo does it, and the public guide each choice follows. Each row is a convention, where it lives, and the upstream page that documents it.

- **Read the linked page before you build.** The link is the source of truth, not the row. If upstream has moved on, follow upstream and update the row.
- **Change the row with the code.** Adopting, dropping or changing a convention changes its row in the same commit.
- **No row without a link.** Where upstream is silent, the row says what the choice rests on instead.

| Practice                                                                                                                               | Where                                                                     | Upstream                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract-first: `@repo/contract` defines inputs, outputs and errors in zod; `@repo/service` implements it.                             | `packages/contract`, `packages/service`                                   | [Define contract](https://orpc.dev/docs/contract-first/define-contract)                                                                                                                  |
| The contract is its own package with no dependency on the database or the service, so every client can import it. Lint holds the wall. | `packages/contract/package.json`, `oxlint.config.ts`                      | [Monorepo setup](https://orpc.dev/docs/best-practices/monorepo-setup)                                                                                                                    |
| The RPC routes export `POST` alone. `RPCLink` sends POST by default and the handler does not accept GET.                               | `apps/web/src/app/api/orpc/**/route.ts`, `apps/web/src/orpc/rpc-route.ts` | [RPC handler](https://orpc.dev/docs/rpc-handler), [RPCLink](https://orpc.dev/docs/client/rpc-link)                                                                                       |
| The browser link throws when used on the server. Server rendering reads through the in-process router client and prefetches.           | `apps/web/src/orpc/client.ts`, `apps/web/src/orpc/server.tsx`             | [Next.js adapter](https://orpc.dev/docs/adapters/next)                                                                                                                                   |
| Queries retry only a transient failure, never an answer the server would repeat, and never on the server.                              | `apps/web/src/orpc/query-client.ts`                                       | [Query retries](https://tanstack.com/query/latest/docs/framework/react/guides/query-retries), [Advanced SSR](https://tanstack.com/query/latest/docs/framework/react/guides/advanced-ssr) |
