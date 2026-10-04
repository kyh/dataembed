import { os } from "./orpc";
import { searchRouter } from "./search/search-router";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({
  search: searchRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
