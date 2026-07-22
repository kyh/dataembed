"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { useTRPC, useTRPCClient } from "@/trpc/react";

const ANON_SESSIONS_KEY = "dataembed:anon-sessions";
const anonSessionIdsSchema = z.array(z.uuid());

/**
 * Attaches any websets created anonymously (ids in localStorage) to the signed
 * in user, then clears the key. The auth form claims eagerly on email login,
 * but the GitHub OAuth path full-page-redirects and never runs that callback —
 * mounting this where authenticated users land covers both. Best-effort: a
 * failed claim leaves the ids in place for the next mount.
 */
export const ClaimAnonSessions = () => {
  const { data: session } = authClient.useSession();
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const claimed = useRef(false);

  useEffect(() => {
    if (!session?.user || claimed.current) return;
    claimed.current = true;
    void (async () => {
      try {
        const raw = window.localStorage.getItem(ANON_SESSIONS_KEY);
        if (!raw) return;
        const parsed = anonSessionIdsSchema.safeParse(JSON.parse(raw));
        if (parsed.success && parsed.data.length > 0) {
          await trpcClient.search.claimSessions.mutate({ sessionIds: parsed.data.slice(0, 20) });
          // Ownership just changed, so the list this user sees did too. This
          // component mounts alongside /websets, which may already have
          // rendered the pre-claim list.
          await queryClient.invalidateQueries({
            queryKey: trpc.search.listSessions.queryKey(),
          });
        }
        window.localStorage.removeItem(ANON_SESSIONS_KEY);
      } catch {
        // Claiming is best-effort — never surface an error here.
        claimed.current = false;
      }
    })();
  }, [session?.user, trpc, trpcClient, queryClient]);

  return null;
};
