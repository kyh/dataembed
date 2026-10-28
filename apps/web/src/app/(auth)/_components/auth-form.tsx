"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { Field, FieldContent, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";
import { useForm } from "@tanstack/react-form";
import { z } from "zod";

import { DEFAULT_NEXT_PATH, safeNextPath } from "@/app/(auth)/_components/next-path";
import { authClient } from "@/auth/auth-client";

// TanStack validators return either a raw string or a `{ message }` issue;
// FieldError reads `.message`, so normalize both shapes to it.
const fieldError = z.union([
  z.string().transform((message) => ({ message })),
  z.object({ message: z.string() }),
]);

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
        const [emailPrefix] = value.email.split("@");
        await authClient.signUp.email({
          email: value.email,
          fetchOptions: {
            onError: (ctx) => {
              toast.error(ctx.error.message);
            },
            onSuccess: handleAuthSuccess,
          },
          name: emailPrefix ?? "User",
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
        password: z.string().min(1, "Password is required"),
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
          <form.Field
            name="email"
            validators={{
              onBlur: z.email("Invalid email address"),
            }}
          >
            {(field) => {
              const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

              return (
                <Field data-invalid={isInvalid} className="gap-1">
                  <FieldLabel className="sr-only" htmlFor="email">
                    Email
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      id="email"
                      data-test="email-input"
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={isInvalid}
                      required
                      type="email"
                      placeholder="name@example.com"
                      autoCapitalize="none"
                      autoComplete="email"
                      autoCorrect="off"
                    />
                  </FieldContent>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              );
            }}
          </form.Field>
          <form.Field
            name="password"
            validators={{
              onBlur: z.string().min(1, "Password is required"),
            }}
          >
            {(field) => {
              const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

              return (
                <Field data-invalid={isInvalid} className="gap-1">
                  <FieldLabel className="sr-only" htmlFor="password">
                    Password
                  </FieldLabel>
                  <FieldContent>
                    <Input
                      id="password"
                      data-test="password-input"
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={isInvalid}
                      required
                      type="password"
                      placeholder="******"
                      autoCapitalize="none"
                      autoComplete="current-password"
                      autoCorrect="off"
                    />
                  </FieldContent>
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              );
            }}
          </form.Field>
        </FieldGroup>
        <Button type="submit" loading={form.state.isSubmitting}>
          {type === "login" ? "Login" : "Register"}
        </Button>
      </form>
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
        <div className="rounded-md bg-green-900/20 p-4">
          <p className="text-sm text-green-200">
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
        <form.Field
          name="email"
          validators={{
            onBlur: z.email("Invalid email address"),
          }}
        >
          {(field) => {
            const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

            return (
              <Field data-invalid={isInvalid} className="gap-1">
                <FieldLabel className="sr-only" htmlFor="reset-email">
                  Email
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="reset-email"
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={isInvalid}
                    required
                    type="email"
                    placeholder="name@example.com"
                    autoCapitalize="none"
                    autoComplete="email"
                    autoCorrect="off"
                  />
                </FieldContent>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
      </FieldGroup>
      <Button type="submit" loading={form.state.isSubmitting}>
        Request Password Reset
      </Button>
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
          password: z.string().min(8, "Password must be at least 8 characters"),
        })
        .refine((data) => data.password === data.confirmPassword, {
          message: "Passwords don't match",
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
        <Button variant="outline" render={<Link href="/auth/password-reset" />}>
          Request a new link
        </Button>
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
        <form.Field
          name="password"
          validators={{
            onBlur: z.string().min(8, "Password must be at least 8 characters"),
          }}
        >
          {(field) => {
            const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

            return (
              <Field data-invalid={isInvalid} className="gap-1">
                <FieldLabel className="sr-only" htmlFor="new-password">
                  New Password
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="new-password"
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={isInvalid}
                    required
                    type="password"
                    placeholder="Enter new password"
                    autoCapitalize="none"
                    autoComplete="new-password"
                    autoCorrect="off"
                  />
                </FieldContent>
                {isInvalid && <FieldError errors={field.state.meta.errors} />}
              </Field>
            );
          }}
        </form.Field>
        <form.Field
          name="confirmPassword"
          validators={{
            onChange: ({ value, fieldApi }) => {
              if (!value) {
                return "Confirm your new password";
              }

              const password = fieldApi.form.getFieldValue("password");
              if (password !== value) {
                return "Passwords don't match";
              }
            },
          }}
        >
          {(field) => {
            const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;

            return (
              <Field data-invalid={isInvalid} className="gap-1">
                <FieldLabel className="sr-only" htmlFor="confirm-password">
                  Confirm New Password
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="confirm-password"
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={isInvalid}
                    required
                    type="password"
                    placeholder="Confirm new password"
                    autoCapitalize="none"
                    autoComplete="new-password"
                    autoCorrect="off"
                  />
                </FieldContent>
                {isInvalid && (
                  <FieldError
                    errors={field.state.meta.errors.map((error) => {
                      const parsed = fieldError.safeParse(error);
                      return parsed.success ? parsed.data : {};
                    })}
                  />
                )}
              </Field>
            );
          }}
        </form.Field>
      </FieldGroup>
      <Button type="submit" loading={form.state.isSubmitting}>
        Update Password
      </Button>
    </form>
  );
};
