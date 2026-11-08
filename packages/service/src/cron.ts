/**
 * Who may run a cron route: Vercel Cron, which sends `Authorization: Bearer <CRON_SECRET>`. With
 * no secret set every call is refused, so a cron route never runs for whoever finds its URL.
 */
import { timingSafeEqual } from "node:crypto";

import { env } from "./env";

/** Whether an `Authorization` header is the cron's bearer, compared in constant time. */
export const isCronCall = (
  authorization: string | null,
  secret: string | undefined = env.CRON_SECRET,
): boolean => {
  if (!secret || authorization === null) {
    return false;
  }
  const given = Buffer.from(authorization);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/**
 * A cron route's answer: 401, in the body oRPC refuses with, to anyone without the cron's bearer;
 * else what `run` did, as JSON.
 */
export const serveCron = async <TAnswer extends object>(
  request: Request,
  run: () => Promise<TAnswer>,
  secret: string | undefined = env.CRON_SECRET,
): Promise<Response> => {
  if (!isCronCall(request.headers.get("authorization"), secret)) {
    return Response.json(
      { code: "UNAUTHORIZED", defined: false, message: "Only the scheduled job may call this." },
      { status: 401 },
    );
  }
  return Response.json(await run());
};
