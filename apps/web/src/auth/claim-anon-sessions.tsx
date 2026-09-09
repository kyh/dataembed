"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { claimAnonSessions } from "@/auth/anon-sessions";
import { authClient } from "@/auth/auth-client";
import { orpc } from "@/orpc/react";

/**
 * Attaches any websets created anonymously (ids in localStorage) to the signed
 * in user, then clears the key. The auth form claims eagerly on email login,
 * but the GitHub OAuth path full-page-redirects and never runs that callback —
 * mounting this where authenticated users land covers both. Best-effort: a
 * failed claim leaves the ids in place for the next mount.
 */
export const ClaimAnonSessions = () => {
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const claimed = useRef(false);

  useEffect(() => {
    if (!session?.user || claimed.current) {
      return;
    }
    claimed.current = true;
    void (async () => {
      try {
        const count = await claimAnonSessions();
        if (count > 0) {
          // Ownership just changed, so the list this user sees did too. This
          // component mounts alongside /websets, which may already have
          // rendered the pre-claim list.
          await queryClient.invalidateQueries({
            queryKey: orpc.search.listSessions.key(),
          });
        }
      } catch {
        // Claiming is best-effort — never surface an error here.
        claimed.current = false;
      }
    })();
  }, [session?.user, queryClient]);

  return null;
};
