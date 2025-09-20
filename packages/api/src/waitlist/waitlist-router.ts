import { waitlist } from "@repo/db/drizzle-schema";

import { createTRPCRouter, publicProcedure } from "../trpc";
import { joinWaitlistInput } from "./waitlist-schema";

export const waitlistRouter = createTRPCRouter({
  join: publicProcedure
    .input(joinWaitlistInput)
    .mutation(async ({ ctx, input }) => {
      const sessionUserId =
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        ctx.session?.user?.id ?? null;

      const [created] = await ctx.db
        .insert(waitlist)
        .values({
          ...input,
          source: process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
          userId: sessionUserId,
        })
        .returning();

      return {
        waitlist: created,
      };
    }),
});
