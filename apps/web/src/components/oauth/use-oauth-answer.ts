"use client";

import { useMutation } from "@tanstack/react-query";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { authRefusalOf } from "@/auth/auth-refusal";
import { useLeaving } from "@/hooks/use-leaving";
import { showError } from "@/lib/show-error";

const describedSchema = z.object({ error_description: z.string().min(1) });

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

type OAuthAnswer =
  | { kind: "allow"; scope: string }
  | { kind: "deny" }
  | { kind: "continue"; href: string };

const consent = async (answer: { accept: true; scope: string } | { accept: false }) => {
  await authClient.oauth2.consent({ ...answer, fetchOptions: { throw: true } });
};

const send = (answer: OAuthAnswer) => {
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
 * `sending` is the answer pressed, from the press until the browser leaves (`useLeaving`): a
 * refusal clears it, and toasts. No mutation key: an answer changes no read.
 */
export const useOAuthAnswer = () => {
  const answer = useMutation({
    meta: { errorToast: false },
    mutationFn: send,
    onError: (error) => showError(oauthProblem(error)),
  });

  const sending = useLeaving(answer) ? (answer.variables?.kind ?? null) : null;

  return { send: answer.mutate, sending };
};
