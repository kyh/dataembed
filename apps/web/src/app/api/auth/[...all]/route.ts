import { getAuth } from "@repo/service/auth/auth";

/** better-auth's endpoints; the instance is made on the first request (`getAuth`). */
const handle = (request: Request) => getAuth().handler(request);

export { handle as GET, handle as POST };
