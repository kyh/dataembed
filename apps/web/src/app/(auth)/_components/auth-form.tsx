"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";
import { z } from "zod";

import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { emailLocalPart } from "@repo/contract/workspace/display-name";
import { DEFAULT_NEXT_PATH, safeNextPath } from "@/auth/next-path";
import { authClient } from "@/auth/auth-client";
import { WaitlistForm } from "@/components/waitlist/waitlist-form";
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
// the caches may hold another account's data. Replace, so Back skips the form; resolved against
// this origin again so nothing off it loads.
const leaveFor = (nextPath: string) => {
  const { origin } = window.location;
  const target = new URL(nextPath, origin);
  window.location.replace(
    target.origin === origin
      ? safeNextPath(`${target.pathname}${target.search}${target.hash}`)
      : DEFAULT_NEXT_PATH,
  );
};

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

type AuthFormProps = {
  type: "login" | "register";
  githubEnabled: boolean;
  nextPath: string;
  initial?: SettledAttempt;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({
  className,
  type,
  githubEnabled,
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

  // Back from GitHub or an app's consent page can restore this page from the back/forward cache
  // still in flight, with both buttons locked.
  const onRestored = useEffectEvent(() => send({ type: "restored" }));
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        onRestored();
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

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
          {type === "login" ? "Login" : "Register"}
        </Button>
      </form>
      {type === "register" && (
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
      )}
    </div>
  );
};

/** better-auth's refusal when it has no way to send the link: this deployment sends no email. */
const RESET_PASSWORD_DISABLED = "RESET_PASSWORD_DISABLED";

export const RequestPasswordResetForm = () => {
  const [emailSent, setEmailSent] = useState(false);

  const form = useAppForm({
    defaultValues: {
      email: "",
    },
    onSubmit: async ({ value }) => {
      await authClient.requestPasswordReset({
        email: value.email,
        fetchOptions: {
          onError: (ctx) => {
            showError(
              ctx.error.code === RESET_PASSWORD_DISABLED
                ? "This deployment sends no email, so passwords can't be reset here. Ask whoever runs it."
                : ctx.error.message,
            );
          },
          onSuccess: () => {
            setEmailSent(true);
          },
        },
        redirectTo: "/auth/password-update",
      });
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
      }),
    },
  });

  if (emailSent) {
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
      <form.AppForm>
        <form.SubmitButton>Request Password Reset</form.SubmitButton>
      </form.AppForm>
    </form>
  );
};

interface UpdatePasswordFormProps {
  token?: string;
}

export const UpdatePasswordForm = ({ token }: UpdatePasswordFormProps) => {
  const router = useRouter();

  const form = useAppForm({
    defaultValues: {
      confirmPassword: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      if (!token) {
        return;
      }
      await authClient.resetPassword({
        fetchOptions: {
          onError: (ctx) => {
            showError(ctx.error.message);
          },
          onSuccess: () => {
            toast.success("Password updated. Log in with your new password.");
            router.replace("/auth/login");
          },
        },
        newPassword: value.password,
        token,
      });
    },
    validators: {
      onSubmit: z
        .object({
          confirmPassword: z.string(),
          password: newPasswordSchema,
        })
        .refine((data) => data.password === data.confirmPassword, {
          error: "Passwords don't match",
          path: ["confirmPassword"],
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
        <form.AppField
          name="confirmPassword"
          validators={{
            onChange: ({ value, fieldApi }) => {
              if (!value) {
                return { message: "Confirm your new password" };
              }
              if (fieldApi.form.getFieldValue("password") !== value) {
                return { message: "Passwords don't match" };
              }
            },
            // Checked again as the password changes too, so the mismatch shown is always current.
            onChangeListenTo: ["password"],
          }}
        >
          {(field) => (
            <field.TextField
              {...AUTH_INPUT_PROPS}
              label="Confirm New Password"
              type="password"
              placeholder="Confirm new password"
              autoComplete="new-password"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitButton>Update Password</form.SubmitButton>
      </form.AppForm>
    </form>
  );
};
