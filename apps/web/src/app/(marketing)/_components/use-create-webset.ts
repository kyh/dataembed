"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ORPCError } from "@orpc/client";

import { rememberAnonSession } from "@/auth/anon-sessions";
import { client, orpc } from "@/orpc/react";
import type { Category } from "./category-chips";

type Messages = {
  empty: string;
  failure: string;
};

/** Shared create-session → redirect flow for the hero and dashboard forms. */
export const useCreateWebset = (messages: Messages) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submit = async (query: string, category: Category) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setError(messages.empty);
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const created = await client.search.createSession({
        originalQuery: trimmed,
        category,
      });
      rememberAnonSession(created.session.id);
      // A cached /websets list is now a session short — refetch it before the
      // user can navigate back to it (queries default to a 30s staleTime).
      await queryClient.invalidateQueries({
        queryKey: orpc.search.listSessions.key(),
      });
      router.push(`/results/${created.session.id}`);
    } catch (cause) {
      console.error(cause);
      // Server messages (e.g. the anonymous rate limit) are user-facing.
      setError(cause instanceof ORPCError ? cause.message : messages.failure);
      setIsSubmitting(false);
    }
  };

  return { submit, error, isSubmitting };
};
