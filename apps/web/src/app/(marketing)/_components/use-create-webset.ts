"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { TRPCClientError } from "@trpc/client";
import { z } from "zod";

import { useTRPCClient } from "@/trpc/react";
import type { Category } from "./category-chips";

type Messages = {
  empty: string;
  failure: string;
};

/** Session ids created before sign-in, claimable after auth. */
const ANON_SESSIONS_KEY = "dataembed:anon-sessions";
const ANON_SESSIONS_CAP = 20;

const storedSessionIds = z.array(z.string());

const rememberAnonSession = (sessionId: string) => {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(ANON_SESSIONS_KEY);
    const parsed = storedSessionIds.safeParse(raw ? JSON.parse(raw) : []);
    const existing = parsed.success ? parsed.data : [];
    const next = [...existing.filter((id) => id !== sessionId), sessionId].slice(
      -ANON_SESSIONS_CAP,
    );
    window.localStorage.setItem(ANON_SESSIONS_KEY, JSON.stringify(next));
  } catch {
    // localStorage unavailable — the session just won't be claimable on sign-in.
  }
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
      rememberAnonSession(created.session.id);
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
