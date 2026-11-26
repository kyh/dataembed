"use client";

import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { hasVisibleText, PERSON_NAME_MAX_LENGTH } from "@repo/contract/workspace/display-name";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { authRefusalOf } from "@/auth/auth-refusal";
import { safeNextPath } from "@/auth/next-path";
import { WaitlistForm } from "@/components/waitlist/waitlist-form";
import { useLeaving } from "@/hooks/use-leaving";
import { usePageRestored } from "@/hooks/use-page-restored";
import { showError } from "@/lib/show-error";

import type { AuthAnswer, SettledAttempt, SignInAttempt, SignInEvent } from "./sign-in-attempt";
import { inFlight, nextAttempt } from "./sign-in-attempt";

const NEW_PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters.`;

const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`);

const currentPasswordSchema = z.string().min(1, "Password is required");

const emailSchema = z.email("Invalid email address");

const nameSchema = z.string().refine(hasVisibleText, "Enter your name");

const AUTH_INPUT_PROPS = {
  autoCapitalize: "none",
  autoCorrect: "off",
  labelClassName: "sr-only",
  required: true,
};

const IDLE: SettledAttempt = { kind: "idle" };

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

    case "verifyEmail": {
      return (
        <output className="bg-muted block rounded-xl p-4 text-sm">
          We sent a link to {attempt.email}. Open it to verify your address, and you&apos;re in.
        </output>
      );
    }

    case "idle":
    case "submitting":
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

const PasswordResetLink = () => (
  <p className="text-muted-foreground text-sm">
    <Link
      href="/auth/password-reset"
      className="text-foreground hover:text-muted-foreground duration-200"
    >
      Forgot password?
    </Link>
  </p>
);

export type AuthFormType = "login" | "register";

type AuthFormProps = {
  type: AuthFormType;
  githubEnabled: boolean;
  /** The deployment sends email, so signing in offers a password reset. */
  passwordResetEnabled: boolean;
  nextPath: string;
  initial?: SettledAttempt;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({
  className,
  type,
  githubEnabled,
  passwordResetEnabled,
  nextPath,
  initial = IDLE,
  ...props
}: AuthFormProps) => {
  const [attempt, setAttempt] = useState<SignInAttempt>(initial);
  const latest = useRef<SignInAttempt>(initial);
  const busy = inFlight(attempt);
  const passwordSchema = type === "register" ? newPasswordSchema : currentPasswordSchema;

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

  const settle = async (answer: Promise<AuthAnswer>) => {
    send(
      await answer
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
      password: "",
    },
    onSubmit: async ({ value }) => {
      if (!send({ email: value.email.trim(), type: "start", via: "email" })) {
        return;
      }

      await settle(
        type === "register"
          ? authClient.signUp.email({
              callbackURL: nextPath,
              email: value.email,
              name: value.name,
              password: value.password,
            })
          : authClient.signIn.email({
              callbackURL: nextPath,
              email: value.email,
              password: value.password,
            }),
      );
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
        name: type === "register" ? nameSchema : z.string(),
        password: passwordSchema,
      }),
    },
  });

  const continueWithGithub = () => {
    if (send({ type: "start", via: "github" })) {
      void settle(authClient.signIn.social({ callbackURL: nextPath, provider: "github" }));
    }
  };

  return (
    <div className={cn("grid gap-6", className)} aria-busy={busy !== null} {...props}>
      <Notice attempt={attempt} />
      {githubEnabled && (
        <>
          <Button
            variant="outline"
            type="button"
            loading={busy === "github"}
            disabled={busy === "email"}
            onClick={continueWithGithub}
          >
            Continue with GitHub
          </Button>
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-background text-muted-foreground px-2">Or</span>
            </div>
          </div>
        </>
      )}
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
          <form.AppField name="password" validators={{ onBlur: passwordSchema }}>
            {(field) => (
              <field.TextField
                {...AUTH_INPUT_PROPS}
                label="Password"
                type="password"
                placeholder="******"
                autoComplete={type === "register" ? "new-password" : "current-password"}
                description={type === "register" ? NEW_PASSWORD_HINT : undefined}
              />
            )}
          </form.AppField>
        </FieldGroup>
        <Button type="submit" loading={busy === "email"} disabled={busy === "github"}>
          {type === "login" ? "Sign in" : "Create account"}
        </Button>
      </form>
      {type === "login" && passwordResetEnabled && <PasswordResetLink />}
      {type === "register" && <SignUpTerms />}
    </div>
  );
};

const RESET_PASSWORD_DISABLED = "RESET_PASSWORD_DISABLED";

export const RequestPasswordResetForm = () => {
  const request = useMutation({
    meta: { errorToast: false },
    mutationFn: async (email: string) =>
      await authClient.requestPasswordReset({
        email,
        fetchOptions: { throw: true },
        redirectTo: "/auth/password-update",
      }),
    onError: (error) => {
      showError(
        authRefusalOf(error)?.code === RESET_PASSWORD_DISABLED
          ? "This deployment sends no email, so passwords can't be reset here. Ask whoever runs it."
          : error,
      );
    },
  });

  const form = useAppForm({
    defaultValues: {
      email: "",
    },
    onSubmit: ({ value }) => {
      request.mutate(value.email);
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
      }),
    },
  });

  if (request.isSuccess) {
    return (
      <div className="space-y-4">
        <div className="bg-muted rounded-xl p-4">
          <p className="text-foreground text-sm">
            If an account exists for that email, a password reset link is on its way. Check your
            inbox and follow the instructions.
          </p>
        </div>
      </div>
    );
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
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
      <Button type="submit" loading={request.isPending}>
        Request Password Reset
      </Button>
    </form>
  );
};

interface UpdatePasswordFormProps {
  token?: string;
}

export const UpdatePasswordForm = ({ token }: UpdatePasswordFormProps) => {
  const router = useRouter();

  const update = useMutation({
    mutationFn: async (reset: { newPassword: string; token: string }) =>
      await authClient.resetPassword({ ...reset, fetchOptions: { throw: true } }),
    onSuccess: () => {
      toast.success("Password updated. Sign in with your new password.");
      router.replace("/auth/login");
    },
  });

  const leaving = useLeaving(update);

  const form = useAppForm({
    defaultValues: {
      password: "",
    },
    onSubmit: ({ value }) => {
      if (token !== undefined && token !== "") {
        update.mutate({ newPassword: value.password, token });
      }
    },
    validators: {
      onSubmit: z.object({
        password: newPasswordSchema,
      }),
    },
  });

  if (token === undefined || token === "") {
    return (
      <div className="space-y-4">
        <div className="bg-destructive/10 rounded-md p-4">
          <p className="text-destructive text-sm">
            This password reset link is invalid or has expired. Request a new one to continue.
          </p>
        </div>
        <Link href="/auth/password-reset" className={buttonVariants({ variant: "outline" })}>
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="password" validators={{ onBlur: newPasswordSchema }}>
          {(field) => (
            <field.TextField
              {...AUTH_INPUT_PROPS}
              label="New Password"
              type="password"
              placeholder="Enter new password"
              autoComplete="new-password"
              description={NEW_PASSWORD_HINT}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <Button type="submit" loading={leaving}>
        Update Password
      </Button>
    </form>
  );
};
