"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@repo/ui/components/button";
import { Field, FieldContent, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "@repo/ui/lib/utils";
import { useForm } from "@tanstack/react-form";
import { z } from "zod";

import { authClient } from "@/auth/auth-client";
import { useTRPCClient } from "@/trpc/react";

const ANON_SESSIONS_KEY = "dataembed:anon-sessions";

const anonSessionIdsSchema = z.array(z.string().uuid());

// Only same-origin paths are safe post-auth targets. Resolving against a
// dummy origin catches protocol-relative ("//evil.com") and backslash
// ("/\\evil.com", which WHATWG normalizes to "//evil.com") payloads that a
// naive startsWith("/") check lets through.
const SAME_ORIGIN = "http://localhost";

const safeNextPath = (next: string | null): string => {
  if (!next || !next.startsWith("/")) return "/websets";
  try {
    const url = new URL(next, SAME_ORIGIN);
    if (url.origin !== SAME_ORIGIN) return "/websets";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/websets";
  }
};

const useNextPath = () => {
  const searchParams = useSearchParams();
  return safeNextPath(searchParams.get("next"));
}

type AuthFormProps = {
  type: "login" | "register";
  githubEnabled: boolean;
} & React.HTMLAttributes<HTMLDivElement>;

export const AuthForm = ({ className, type, githubEnabled, ...props }: AuthFormProps) => {
  const router = useRouter();
  const nextPath = useNextPath();
  const trpcClient = useTRPCClient();
  const [submittingGithub, setSubmittingGithub] = useState(false);

  const claimAnonSessions = async () => {
    try {
      const raw = window.localStorage.getItem(ANON_SESSIONS_KEY);
      if (!raw) return;
      const parsed = anonSessionIdsSchema.safeParse(JSON.parse(raw));
      if (parsed.success && parsed.data.length > 0) {
        await trpcClient.search.claimSessions.mutate({
          sessionIds: parsed.data.slice(0, 20),
        });
      }
      window.localStorage.removeItem(ANON_SESSIONS_KEY);
    } catch {
      // Claiming is best-effort; never block the post-auth redirect.
    }
  };

  const handleAuthSuccess = async () => {
    await claimAnonSessions();
    router.replace(nextPath);
  };

  const form = useForm({
    defaultValues: {
      email: "",
      password: "",
    },
    validators: {
      onSubmit: z.object({
        email: z.email("Invalid email address"),
        password: z.string().min(1, "Password is required"),
      }),
    },
    onSubmit: async ({ value }) => {
      if (type === "register") {
        const emailPrefix = value.email.split("@")[0];
        await authClient.signUp.email({
          email: value.email,
          password: value.password,
          name: emailPrefix ?? "User",
          fetchOptions: {
            onSuccess: handleAuthSuccess,
            onError: (ctx) => {
              toast.error(ctx.error.message);
            },
          },
        });
      }

      if (type === "login") {
        await authClient.signIn.email({
          email: value.email,
          password: value.password,
          fetchOptions: {
            onSuccess: handleAuthSuccess,
            onError: (ctx) => {
              toast.error(ctx.error.message);
            },
          },
        });
      }
    },
  });

  const handleAuthWithGithub = async () => {
    setSubmittingGithub(true);
    await authClient.signIn.social({
      provider: "github",
      callbackURL: nextPath,
      fetchOptions: {
        onError: (ctx) => {
          toast.error(ctx.error.message);
          setSubmittingGithub(false);
        },
      },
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
        <Button loading={form.state.isSubmitting}>{type === "login" ? "Login" : "Register"}</Button>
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
    validators: {
      onSubmit: z.object({
        email: z.email("Invalid email address"),
      }),
    },
    onSubmit: async ({ value }) => {
      await authClient.requestPasswordReset({
        email: value.email,
        redirectTo: "/auth/password-update",
        fetchOptions: {
          onSuccess: () => {
            setEmailSent(true);
          },
          onError: (ctx) => {
            toast.error(ctx.error.message);
          },
        },
      });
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
      <Button loading={form.state.isSubmitting}>Request Password Reset</Button>
    </form>
  );
};

export const UpdatePasswordForm = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const form = useForm({
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
    validators: {
      onSubmit: z
        .object({
          password: z.string().min(8, "Password must be at least 8 characters"),
          confirmPassword: z.string(),
        })
        .refine((data) => data.password === data.confirmPassword, {
          message: "Passwords don't match",
          path: ["confirmPassword"],
        }),
    },
    onSubmit: async ({ value }) => {
      if (!token) return;
      await authClient.resetPassword({
        newPassword: value.password,
        token,
        fetchOptions: {
          onSuccess: () => {
            toast.success("Password updated. Log in with your new password.");
            router.replace("/auth/login");
          },
          onError: (ctx) => {
            toast.error(ctx.error.message);
          },
        },
      });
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
                    errors={field.state.meta.errors.map((error) =>
                      typeof error === "string" ? { message: error } : error,
                    )}
                  />
                )}
              </Field>
            );
          }}
        </form.Field>
      </FieldGroup>
      <Button loading={form.state.isSubmitting}>Update Password</Button>
    </form>
  );
};
