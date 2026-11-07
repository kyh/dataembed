"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@repo/ui/components/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";
import { useForm } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { z } from "zod";

import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { emailLocalPart } from "@repo/contract/workspace/display-name";
import { DEFAULT_NEXT_PATH, safeNextPath } from "@/app/(auth)/_components/next-path";
import { authClient } from "@/auth/auth-client";

/** The password policy, as the new-password fields state it. */
const NEW_PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters.`;

/** A password being chosen: as long as an account takes (`PASSWORD_MIN_LENGTH`). */
const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`);

/** The password of an account signing in. */
const currentPasswordSchema = z.string().min(1, "Password is required");

interface AuthFieldProps {
  autoComplete: "current-password" | "email" | "new-password";
  /** Shown under the input while it isn't showing an error. */
  description?: string;
  /** A form field whose validators answer `{ message }` issues, which `FieldError` reads. */
  field: AnyFieldApi;
  id: string;
  /** Read by screen readers; the placeholder shows the field. */
  label: string;
  placeholder: string;
  type: "email" | "password";
}

/** One of the auth forms' inputs, with its error once it was left invalid. */
const AuthField = ({
  autoComplete,
  description,
  field,
  id,
  label,
  placeholder,
  type,
}: AuthFieldProps) => {
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;
  const descriptionId = `${id}-description`;
  const showsDescription = description !== undefined && !isInvalid;
  return (
    <Field data-invalid={isInvalid} className="gap-1">
      <FieldLabel className="sr-only" htmlFor={id}>
        {label}
      </FieldLabel>
      <FieldContent>
        <Input
          id={id}
          name={field.name}
          value={field.state.value}
          onBlur={field.handleBlur}
          onChange={(event) => field.handleChange(event.target.value)}
          aria-describedby={showsDescription ? descriptionId : undefined}
          aria-invalid={isInvalid}
          required
          type={type}
          placeholder={placeholder}
          autoCapitalize="none"
          autoComplete={autoComplete}
          autoCorrect="off"
        />
      </FieldContent>
      {showsDescription && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {isInvalid && <FieldError errors={field.state.meta.errors} />}
    </Field>
  );
};

/**
 * A sign-in or sign-up that continued an app's OAuth authorization (the page carried its signed
 * query): it answers where to go next — the workspace picker, the consent page or back to the app.
 */
const continuedAuthorizationSchema = z.object({ redirect: z.literal(true), url: z.string() });

type AuthFormProps = {
  type: "login" | "register";
  githubEnabled: boolean;
  /** Resolved server-side by the page from `?next=` — see next-path.ts. */
  nextPath: string;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({ className, type, githubEnabled, nextPath, ...props }: AuthFormProps) => {
  const [submittingGithub, setSubmittingGithub] = useState(false);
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

  const form = useForm({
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
        email: z.email("Invalid email address"),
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
          <form.Field name="email" validators={{ onBlur: z.email("Invalid email address") }}>
            {(field) => (
              <AuthField
                field={field}
                id="email"
                label="Email"
                type="email"
                placeholder="name@example.com"
                autoComplete="email"
              />
            )}
          </form.Field>
          <form.Field name="password" validators={{ onBlur: passwordSchema }}>
            {(field) => (
              <AuthField
                field={field}
                id="password"
                label="Password"
                type="password"
                placeholder="******"
                autoComplete={type === "register" ? "new-password" : "current-password"}
                description={type === "register" ? NEW_PASSWORD_HINT : undefined}
              />
            )}
          </form.Field>
        </FieldGroup>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" loading={isSubmitting}>
              {type === "login" ? "Login" : "Register"}
            </Button>
          )}
        </form.Subscribe>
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

  const form = useForm({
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
        email: z.email("Invalid email address"),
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
        <form.Field name="email" validators={{ onBlur: z.email("Invalid email address") }}>
          {(field) => (
            <AuthField
              field={field}
              id="reset-email"
              label="Email"
              type="email"
              placeholder="name@example.com"
              autoComplete="email"
            />
          )}
        </form.Field>
      </FieldGroup>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <Button type="submit" loading={isSubmitting}>
            Request Password Reset
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
};

interface UpdatePasswordFormProps {
  /** Read server-side by the page from `?token=`. */
  token?: string;
}

export const UpdatePasswordForm = ({ token }: UpdatePasswordFormProps) => {
  const router = useRouter();

  const form = useForm({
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
        <form.Field name="password" validators={{ onBlur: newPasswordSchema }}>
          {(field) => (
            <AuthField
              field={field}
              id="new-password"
              label="New Password"
              type="password"
              placeholder="Enter new password"
              autoComplete="new-password"
              description={NEW_PASSWORD_HINT}
            />
          )}
        </form.Field>
        <form.Field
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
            <AuthField
              field={field}
              id="confirm-password"
              label="Confirm New Password"
              type="password"
              placeholder="Confirm new password"
              autoComplete="new-password"
            />
          )}
        </form.Field>
      </FieldGroup>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <Button type="submit" loading={isSubmitting}>
            Update Password
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
};
