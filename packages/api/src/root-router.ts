import { organizationRouter } from "./organization/organization-router";
import { searchRouter } from "./search/search-router";
import { createTRPCRouter } from "./trpc";
import { waitlistRouter } from "./waitlist/waitlist-router";

export const appRouter = createTRPCRouter({
  waitlist: waitlistRouter,
  organization: organizationRouter,
  search: searchRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
