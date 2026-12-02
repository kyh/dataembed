import { setupServer } from "msw/node";

/** The app server for component suites: each test answers the requests it expects with `server.use`. */
export const server = setupServer();
