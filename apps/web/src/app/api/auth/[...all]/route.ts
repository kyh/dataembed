import { getAuth } from "@repo/service/auth/auth";
import { toNextJsHandler } from "better-auth/next-js";

/** better-auth's endpoints; the instance is made on the first request (`getAuth`). */
export const { GET, POST } = toNextJsHandler(async (request) => await getAuth().handler(request));
