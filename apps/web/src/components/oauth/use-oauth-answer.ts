"use client";

import { useMutation } from "@tanstack/react-query";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { authRefusalOf } from "@/auth/auth-refusal";
import { usePageRestored } from "@/hooks/use-page-restored";
import { showError } from "@/lib/show-error";

/** The provider's own description of a refusal, in the body of its answer. */
const describedSchema = z.object({ error_description: z.string().min(1) });

/** A refused step in the provider's words; an answer that never came, as any failed call. */
const oauthProblem = (error: Error) => {
  const refusal = authRefusalOf(error);
  if (refusal === null) {
    return error;
  }
  return (
    describedSchema.safeParse(refusal.body).data?.error_description ??
    refusal.message ??
    "That didn't work. Start again from the app you're connecting."
  );
};

/** What a person answers on an OAuth page: each leaves it, back to the app or on to the next step. */
export type OAuthAnswer =
  | { kind: "allow"; scope: string }
  /** The app hears `access_denied`. */
  | { kind: "deny" }
  | { kind: "continue"; href: string };

const consent = async (answer: { accept: true; scope: string } | { accept: false }) => {
  // better-auth's client follows the provider's answer back to the app.
  await authClient.oauth2.consent({ ...answer, fetchOptions: { throw: true } });
};

const send = (answer: OAuthAnswer): Promise<void> => {
  switch (answer.kind) {
    case "allow": {
      return consent({ accept: true, scope: answer.scope });
    }
    case "deny": {
      return consent({ accept: false });
    }
    case "continue": {
      window.location.assign(answer.href);
      return Promise.resolve();
    }
    default: {
      return answer satisfies never;
    }
  }
};

/**
 * `sending` is the answer pressed, from the press until the browser leaves: it stays set once the
 * answer succeeds, and clears when it's refused (the refusal toasts) or when Back brings the page
 * back from the back/forward cache. No mutation key: an answer changes no read.
 */
export const useOAuthAnswer = () => {
  const answer = useMutation({
    meta: { errorToast: false },
    mutationFn: send,
    onError: (error) => showError(oauthProblem(error)),
  });
  usePageRestored(answer.reset);
  const sending = answer.isPending || answer.isSuccess ? (answer.variables?.kind ?? null) : null;
  return { send: answer.mutate, sending };
};
