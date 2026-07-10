import { searchRouter } from "./search/search-router";
import { createTRPCRouter } from "./trpc";

export const appRouter = createTRPCRouter({
  search: searchRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
