import { searchRouter } from "./search/search-router";

export const appRouter = {
  search: searchRouter,
};

// export type definition of API
export type AppRouter = typeof appRouter;
