"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";
import { z } from "zod";

import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { emailLocalPart } from "@repo/contract/workspace/display-name";
import { DEFAULT_NEXT_PATH, safeNextPath } from "@/app/(auth)/_components/next-path";
import { authClient } from "@/auth/auth-client";
import { WaitlistForm } from "@/components/waitlist/waitlist-form";

/** The password policy, as the new-password fields state it. */
const NEW_PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters.`;

/** A password being chosen: as long as an account takes (`PASSWORD_MIN_LENGTH`). */
const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`);

/** The password of an account signing in. */
const currentPasswordSchema = z.string().min(1, "Password is required");

const emailSchema = z.email("Invalid email address");

/**
 * What every auth input shares: required, and taken as typed (an email or a password isn't
 * prose). The label is for screen readers; the placeholder shows the field.
 */
const AUTH_INPUT_PROPS = {
  autoCapitalize: "none",
  autoCorrect: "off",
  labelClassName: "sr-only",
  required: true,
};

/**
 * A sign-in or sign-up that continued an app's OAuth authorization (the page carried its signed
 * query): it answers where to go next — the workspace picker, the consent page or back to the app.
 */
const continuedAuthorizationSchema = z.object({ redirect: z.literal(true), url: z.string() });

/**
 * What the form says above itself: nothing, that sign-up is invite-only and the address (empty
 * when GitHub's was refused) isn't let in yet, or that a sign-in better-auth sent back failed.
 */
type Notice =
  | { kind: "failed"; code: string }
  | { kind: "none" }
  | { email: string; kind: "not-approved" };

const noticeOf = (errorCode: string | null): Notice => {
  if (errorCode === null) {
    return { kind: "none" };
  }
  return errorCode === SIGN_UP_NOT_APPROVED
    ? { email: "", kind: "not-approved" }
    : { code: errorCode, kind: "failed" };
};

const NotApproved = ({ email }: { email: string }) => (
  <div role="alert" className="bg-muted/50 grid gap-3 rounded-md border p-4 text-sm">
    <p>
      Dataembed is invite-only for now, and {email === "" ? "that address" : email} isn&apos;t let
      in yet. Join the waitlist and we&apos;ll email you once you&apos;re in. Invited to a
      workspace? Sign up with the address the invitation went to.
    </p>
    <WaitlistForm key={email} defaultEmail={email} />
  </div>
);

const NoticeView = ({ notice }: { notice: Notice }) => {
  switch (notice.kind) {
    case "failed": {
      return (
        <p role="alert" className="text-destructive text-center text-sm">
          That sign-in didn&apos;t finish ({notice.code}). Try again.
        </p>
      );
    }
    case "none": {
      return null;
    }
    case "not-approved": {
      return <NotApproved email={notice.email} />;
    }
    default: {
      return notice satisfies never;
    }
  }
};

type AuthFormProps = {
  type: "login" | "register";
  githubEnabled: boolean;
  /** Resolved server-side by the page from `?next=` — see next-path.ts. */
  nextPath: string;
  /** A sign-in better-auth sent back to the page (`?error=`), read by the page — auth-error.ts. */
  errorCode?: string | null;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({
  className,
  type,
  githubEnabled,
  nextPath,
  errorCode = null,
  ...props
}: AuthFormProps) => {
  const [submittingGithub, setSubmittingGithub] = useState(false);
  const [notice, setNotice] = useState<Notice>(() => noticeOf(errorCode));
  const passwordSchema = type === "register" ? newPasswordSchema : currentPasswordSchema;

  // A page load, not a client navigation: the router may hold a redirect to this login page for
  // `nextPath` (a session that expired mid-visit), and the router and query caches may hold
  // another account's pages and data. A load starts all of them afresh as the new session.
  // Replace, so Back doesn't return to the form. The page already narrowed `nextPath` with
  // safeNextPath; it is resolved again against this origin so nothing off it is ever loaded.
  // Signing in during an app's OAuth sign-in answers where the authorization goes next instead,
  // and better-auth's client goes there itself.
  const handleAuthSuccess = ({ data }: { data: unknown }) => {
    if (continuedAuthorizationSchema.safeParse(data).success) {
      return;
    }
    const { origin } = window.location;
    const target = new URL(nextPath, origin);
    window.location.replace(
      target.origin === origin
        ? safeNextPath(`${target.pathname}${target.search}${target.hash}`)
        : DEFAULT_NEXT_PATH,
    );
  };

  const form = useAppForm({
    defaultValues: {
      email: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      if (type === "register") {
        await authClient.signUp.email({
          email: value.email,
          fetchOptions: {
            onError: (ctx) => {
              if (ctx.error.code === SIGN_UP_NOT_APPROVED) {
                setNotice({ email: value.email.trim(), kind: "not-approved" });
                return;
              }
              toast.error(ctx.error.message);
            },
            onSuccess: handleAuthSuccess,
          },
          name: emailLocalPart(value.email),
          password: value.password,
        });
      }

      if (type === "login") {
        await authClient.signIn.email({
          email: value.email,
          fetchOptions: {
            onError: (ctx) => {
              toast.error(ctx.error.message);
            },
            onSuccess: handleAuthSuccess,
          },
          password: value.password,
        });
      }
    },
    validators: {
      onSubmit: z.object({
        email: emailSchema,
        password: passwordSchema,
      }),
    },
  });

  const handleAuthWithGithub = async () => {
    setSubmittingGithub(true);
    await authClient.signIn.social({
      callbackURL: nextPath,
      fetchOptions: {
        onError: (ctx) => {
          toast.error(ctx.error.message);
          setSubmittingGithub(false);
        },
      },
      provider: "github",
    });
  };

  return (
    <div className={cn("grid gap-6", className)} {...props}>
      <NoticeView notice={notice} />
      {githubEnabled && (
        <>
          <Button
            variant="outline"
            type="button"
            loading={submittingGithub}
            onClick={handleAuthWithGithub}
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
        <form.AppForm>
          <form.SubmitButton>{type === "login" ? "Login" : "Register"}</form.SubmitButton>
        </form.AppForm>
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
            toast.error(ctx.error.message);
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
  /** Read server-side by the page from `?token=`. */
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
            toast.error(ctx.error.message);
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
