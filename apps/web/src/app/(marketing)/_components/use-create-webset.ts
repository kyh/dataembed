"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { TRPCClientError } from "@trpc/client";

import { useTRPCClient } from "@/trpc/react";
import type { Category } from "./category-chips";

type Messages = {
  empty: string;
  failure: string;
};

/** Shared create-session → redirect flow for the hero and dashboard forms. */
export const useCreateWebset = (messages: Messages) => {
  const router = useRouter();
  const trpcClient = useTRPCClient();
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
      const created = await trpcClient.search.createSession.mutate({
        originalQuery: trimmed,
        category,
      });
      router.push(`/results/${created.session.id}`);
    } catch (cause) {
      console.error(cause);
      // Server messages (e.g. the anonymous rate limit) are user-facing.
      setError(cause instanceof TRPCClientError ? cause.message : messages.failure);
      setIsSubmitting(false);
    }
  };

  return { submit, error, isSubmitting };
};
