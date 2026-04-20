import { organizationRouter } from "./organization/organization-router";
import { searchRouter } from "./search/search-router";
import { createTRPCRouter } from "./trpc";

export const appRouter = createTRPCRouter({
  organization: organizationRouter,
  search: searchRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
