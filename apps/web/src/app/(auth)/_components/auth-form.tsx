"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { z } from "zod";

import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { emailLocalPart } from "@repo/contract/workspace/display-name";
import { safeNextPath } from "@/auth/next-path";
import { authClient } from "@/auth/auth-client";
import { authRefusalOf } from "@/auth/auth-refusal";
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

/** Taken as typed: an email or a password isn't prose. */
const AUTH_INPUT_PROPS = {
  autoCapitalize: "none",
  autoCorrect: "off",
  labelClassName: "sr-only",
  required: true,
};

const IDLE: SettledAttempt = { kind: "idle" };

// A page load, not a client navigation: the router may cache a redirect to this login page, and
// the caches may hold another account's data. Replace, so Back skips the form; narrowed again here.
const leaveFor = (nextPath: string) => window.location.replace(safeNextPath(nextPath));

const NotApproved = ({ email }: { email: string | null }) => (
  <div role="alert" className="bg-muted/50 grid gap-3 rounded-md border p-4 text-sm">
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
        <p role="alert" className="text-destructive text-center text-sm">
          {attempt.message}
        </p>
      );
    }
    case "notApproved": {
      return <NotApproved email={attempt.email} />;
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
  <p className="text-muted-foreground px-8 text-center text-sm">
    By creating an account you agree to the{" "}
    <a href="/terms" target="_blank" rel="noreferrer" className="underline">
      Terms of Use
    </a>{" "}
    and acknowledge the{" "}
    <a href="/privacy" target="_blank" rel="noreferrer" className="underline">
      Privacy Policy
    </a>
    .
  </p>
);

const PasswordResetLink = () => (
  <p className="text-muted-foreground px-8 text-center text-sm">
    <Link href="/auth/password-reset" className="underline">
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
  // The handlers read this, not `attempt`: a second press, or TanStack's submit after its
  // validation microtask, must see an attempt React hasn't rendered yet.
  const latest = useRef<SignInAttempt>(initial);
  const busy = inFlight(attempt);
  const passwordSchema = type === "register" ? newPasswordSchema : currentPasswordSchema;

  const send = (event: SignInEvent): boolean => {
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
      await answer.then(
        (result): SignInEvent => ({ answer: result, type: "answered" }),
        (): SignInEvent => ({ type: "unreachable" }),
      ),
    );
  };

  usePageRestored(() => send({ type: "restored" }));

  const form = useAppForm({
    defaultValues: {
      email: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      if (!send({ email: value.email.trim(), type: "start", via: "email" })) {
        return;
      }
      await settle(
        type === "register"
          ? authClient.signUp.email({
              email: value.email,
              name: emailLocalPart(value.email),
              password: value.password,
            })
          : authClient.signIn.email({ email: value.email, password: value.password }),
      );
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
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

/** better-auth's refusal when it has no way to send the link: this deployment sends no email. */
const RESET_PASSWORD_DISABLED = "RESET_PASSWORD_DISABLED";

export const RequestPasswordResetForm = () => {
  const request = useMutation({
    // In our words when the deployment can't send the link; any other failure as every mutation's.
    meta: { errorToast: false },
    mutationFn: (email: string) =>
      authClient.requestPasswordReset({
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
      <div className="space-y-4 text-center">
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-4">
          <p className="text-sm text-emerald-700 dark:text-emerald-300">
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
    mutationFn: (reset: { newPassword: string; token: string }) =>
      authClient.resetPassword({ ...reset, fetchOptions: { throw: true } }),
    onSuccess: () => {
      toast.success("Password updated. Sign in with your new password.");
      router.replace("/auth/login");
    },
  });
  // Until the sign-in page has opened: the link's token is spent.
  const leaving = useLeaving(update);

  const form = useAppForm({
    defaultValues: {
      password: "",
    },
    onSubmit: ({ value }) => {
      if (token) {
        update.mutate({ newPassword: value.password, token });
      }
    },
    validators: {
      onSubmit: z.object({
        password: newPasswordSchema,
      }),
    },
  });

  if (!token) {
    return (
      <div className="space-y-4 text-center">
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
