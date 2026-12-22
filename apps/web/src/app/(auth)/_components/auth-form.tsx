"use client";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { hasVisibleText, PERSON_NAME_MAX_LENGTH } from "@repo/contract/workspace/display-name";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { OTPInput } from "@repo/ui/components/otp-input";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import type { AuthAnswer } from "#/auth/auth-answer.ts";
import { answerOf } from "#/auth/auth-answer.ts";
import { authClient } from "#/auth/auth-client.ts";
import { safeNextPath } from "#/auth/next-path.ts";
import { codeErrorMessage, SIGN_IN_CODE_LENGTH, UNREACHABLE_MESSAGE } from "#/auth/sign-in-code.ts";
import { WaitlistForm } from "#/components/waitlist/waitlist-form.tsx";
import { usePageRestored } from "#/hooks/use-page-restored.ts";

import { ClaudeButton } from "./claude-button.tsx";
import type { Provider, SettledAttempt, SignInAttempt, SignInEvent } from "./sign-in-attempt.ts";
import { inFlight, nextAttempt } from "./sign-in-attempt.ts";

const emailSchema = z.email("Invalid email address");

const nameSchema = z.string().refine(hasVisibleText, "Enter your name");

const AUTH_INPUT_PROPS = {
  autoCapitalize: "none",
  autoCorrect: "off",
  labelClassName: "sr-only",
  required: true,
};

const IDLE: SettledAttempt = { kind: "idle" };

const CODE_ERROR_ID = "code-error";

const leaveFor = (nextPath: string) => {
  window.location.replace(safeNextPath(nextPath));
};

const NotApproved = ({ email }: { email: string | null }) => (
  <div role="alert" className="bg-muted grid gap-3 rounded-xl p-4 text-sm">
    <p>
      Dataembed is invite-only for now, and {email ?? "that address"} isn&apos;t let in yet. Join
      the waitlist and we&apos;ll email you once you&apos;re in. Invited to a workspace? Sign up
      with the address the invitation went to.
    </p>
    <WaitlistForm key={email ?? ""} defaultEmail={email ?? ""} />
  </div>
);

const Notice = ({ attempt }: { attempt: SignInAttempt }) => {
  switch (attempt.kind) {
    case "failed": {
      return (
        <p role="alert" className="text-destructive text-sm">
          {attempt.message}
        </p>
      );
    }

    case "notApproved": {
      return <NotApproved email={attempt.email} />;
    }

    case "idle":
    case "submitting":
    case "code":
    case "redirecting": {
      return null;
    }

    default: {
      return attempt satisfies never;
    }
  }
};

/** What creating an account agrees to, under the sign-up form. */
export const SignUpTerms = () => (
  <p className="text-muted-foreground text-sm">
    By creating an account you agree to the{" "}
    <a
      href="/terms"
      target="_blank"
      rel="noreferrer"
      className="text-foreground hover:text-muted-foreground duration-200"
    >
      Terms of Use
    </a>{" "}
    and acknowledge the{" "}
    <a
      href="/privacy"
      target="_blank"
      rel="noreferrer"
      className="text-foreground hover:text-muted-foreground duration-200"
    >
      Privacy Policy
    </a>
    .
  </p>
);

interface CodeStepProps {
  email: string;
  name: string;
  onAnswer: (answer: AuthAnswer) => void;
  onBack: () => void;
}

const CodeStep = ({ email, name, onAnswer, onBack }: CodeStepProps) => {
  const [resending, setResending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resend = async () => {
    setError(null);
    setResending(true);

    const answer = await answerOf(
      authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" }),
    ).catch(() => null);

    setResending(false);

    if (answer === null) {
      setError(UNREACHABLE_MESSAGE);
    } else if (answer.error) {
      setError(codeErrorMessage(answer.error));
    } else {
      toast.success(`Sent a new code to ${email}.`);
    }
  };

  const verify = async (otp: string) => {
    setVerifying(true);

    const answer = await answerOf(
      authClient.signIn.emailOtp({ email, name: name === "" ? undefined : name, otp }),
    ).catch(() => null);

    if (answer === null || answer.error) {
      setVerifying(false);
    }

    if (answer === null) {
      setError(UNREACHABLE_MESSAGE);

      return null;
    }

    if (answer.error) {
      if (answer.error.code === SIGN_UP_NOT_APPROVED) {
        onAnswer(answer);
      } else {
        setError(codeErrorMessage(answer.error));
      }

      return null;
    }

    return answer;
  };

  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground text-sm">
        We sent a {SIGN_IN_CODE_LENGTH}-digit code to{" "}
        <span className="text-foreground">{email}</span>. Enter it to continue.
      </p>
      <Field className="items-start" data-invalid={error !== null}>
        <FieldLabel className="sr-only" htmlFor="code">
          Sign-in code
        </FieldLabel>
        <OTPInput
          id="code"
          data-test="code-input"
          length={SIGN_IN_CODE_LENGTH}
          group
          autoFocus
          className="items-start"
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : CODE_ERROR_ID}
          verify={verify}
          onValueChange={() => {
            setError(null);
          }}
          onSuccess={onAnswer}
        />
        <FieldError id={CODE_ERROR_ID}>{error}</FieldError>
      </Field>
      <div className="flex justify-between">
        <Button
          variant="link"
          size="sm"
          type="button"
          className="px-0"
          disabled={verifying}
          onClick={onBack}
        >
          Use a different email
        </Button>
        <Button
          variant="link"
          size="sm"
          type="button"
          className="px-0"
          disabled={verifying}
          loading={resending}
          onClick={() => {
            void resend();
          }}
        >
          Resend code
        </Button>
      </div>
    </div>
  );
};

const noEmailMessageOf = (offered: readonly string[]) =>
  offered.length === 0
    ? "This deployment sends no email and has no other sign-in, so nobody can sign in yet. Ask whoever runs it."
    : `This deployment sends no email, so sign in with ${offered.join(" or ")}.`;

const NoEmail = ({ offered }: { offered: readonly string[] }) => (
  <p className="text-muted-foreground text-sm">{noEmailMessageOf(offered)}</p>
);

export type AuthFormType = "login" | "register";

type AuthFormProps = {
  type: AuthFormType;
  claudeEnabled: boolean;
  /** Claude's connector dialog sent the person (`idp_hint=claude`): open on Claude alone. */
  claudeFirst: boolean;
  githubEnabled: boolean;
  /** The deployment sends email, so a code can sign a person in. */
  emailEnabled: boolean;
  nextPath: string;
  initial?: SettledAttempt;
} & React.HTMLAttributes<HTMLDivElement>;

/** Signs in or up: Claude, GitHub, or an email address and the code sent to it. */
export const AuthForm = ({
  className,
  type,
  claudeEnabled,
  claudeFirst,
  githubEnabled,
  emailEnabled,
  nextPath,
  initial = IDLE,
  ...props
}: AuthFormProps) => {
  const [attempt, setAttempt] = useState<SignInAttempt>(initial);
  const [claudeOnly, setClaudeOnly] = useState(claudeFirst);
  const latest = useRef<SignInAttempt>(initial);
  const busy = inFlight(attempt);

  const send = (event: SignInEvent) => {
    const after = nextAttempt(latest.current, event);

    if (after === null) {
      return false;
    }

    latest.current = after;
    setAttempt(after);

    if (after.kind === "redirecting" && after.by === "page") {
      leaveFor(nextPath);
    }

    return true;
  };

  const settle = async (call: Promise<unknown>) => {
    send(
      await answerOf(call)
        .then((result) => ({ answer: result, type: "answered" }) satisfies SignInEvent)
        .catch(() => ({ type: "unreachable" }) satisfies SignInEvent),
    );
  };

  usePageRestored(() => {
    send({ type: "restored" });
  });

  const form = useAppForm({
    defaultValues: {
      email: "",
      name: "",
    },
    onSubmit: async ({ value }) => {
      const email = value.email.trim();

      if (!send({ email, name: value.name, type: "start", via: "email" })) {
        return;
      }

      await settle(authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" }));
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
        name: type === "register" ? nameSchema : z.string(),
      }),
    },
  });

  const continueWith = (provider: Provider) => {
    if (send({ type: "start", via: provider })) {
      void settle(
        authClient.signIn.social({
          callbackURL: nextPath,
          errorCallbackURL: `${window.location.pathname}${window.location.search}`,
          provider,
        }),
      );
    }
  };

  const claudeButton = (
    <ClaudeButton
      className="w-full"
      redirecting={busy === "claude"}
      onClick={() => {
        continueWith("claude");
      }}
    />
  );

  if (claudeOnly) {
    return (
      <div className={cn("grid gap-6", className)} aria-busy={busy !== null} {...props}>
        <Notice attempt={attempt} />
        <p className="text-muted-foreground text-sm">
          Sign in to Dataembed, or create your account, with your Claude account.
        </p>
        {claudeButton}
        <SignUpTerms />
        <Button
          variant="link"
          size="sm"
          type="button"
          className="justify-self-start px-0"
          disabled={busy !== null}
          onClick={() => {
            setClaudeOnly(false);
          }}
        >
          Use a different login
        </Button>
      </div>
    );
  }

  if (attempt.kind === "code") {
    return (
      <div className={cn("grid gap-6", className)} {...props}>
        <CodeStep
          email={attempt.email}
          name={attempt.name}
          onAnswer={(answer) => {
            send({ answer, type: "answered" });
          }}
          onBack={() => {
            send({ type: "back" });
          }}
        />
      </div>
    );
  }

  return (
    <div className={cn("grid gap-6", className)} aria-busy={busy !== null} {...props}>
      <Notice attempt={attempt} />
      {claudeEnabled || githubEnabled ? (
        <div className="grid gap-2">
          {claudeEnabled && claudeButton}
          {githubEnabled && (
            <Button
              variant="outline"
              type="button"
              loading={busy === "github"}
              disabled={busy !== null && busy !== "github"}
              onClick={() => {
                continueWith("github");
              }}
            >
              Continue with GitHub
            </Button>
          )}
        </div>
      ) : null}
      {(claudeEnabled || githubEnabled) && emailEnabled && (
        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <span className="w-full border-t" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background text-muted-foreground px-2">Or</span>
          </div>
        </div>
      )}
      {emailEnabled ? (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <FieldGroup className="gap-2">
            {type === "register" && (
              <form.AppField name="name" validators={{ onBlur: nameSchema }}>
                {(field) => (
                  <field.TextField
                    {...AUTH_INPUT_PROPS}
                    label="Name"
                    placeholder="Your name"
                    autoCapitalize="words"
                    autoComplete="name"
                    maxLength={PERSON_NAME_MAX_LENGTH}
                  />
                )}
              </form.AppField>
            )}
            <form.AppField name="email" validators={{ onBlur: emailSchema }}>
              {(field) => (
                <field.TextField
                  {...AUTH_INPUT_PROPS}
                  label="Email"
                  type="email"
                  placeholder="name@example.com"
                  autoComplete="email"
                />
              )}
            </form.AppField>
          </FieldGroup>
          <Button
            type="submit"
            loading={busy === "email"}
            disabled={busy !== null && busy !== "email"}
          >
            Continue with email
          </Button>
        </form>
      ) : (
        <NoEmail
          offered={[...(claudeEnabled ? ["Claude"] : []), ...(githubEnabled ? ["GitHub"] : [])]}
        />
      )}
      {(type === "register" || claudeEnabled) && <SignUpTerms />}
    </div>
  );
};
