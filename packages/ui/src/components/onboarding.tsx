"use client";

import { InputGroup, InputGroupAddon, InputGroupButton } from "@repo/ui/components/input-group";
import { cn } from "cn";
import { ArrowRightIcon } from "lucide-react";
import * as React from "react";

/** A page that asks one thing: the question on the left, and what it makes on the right. */
const Onboarding = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="onboarding"
    className={cn("@container relative flex min-h-0 flex-1 overflow-hidden", className)}
    {...props}
  />
);

/** `align`: where its step stands. At the top, a list that loads or changes moves nothing above it. */
const OnboardingMain = ({
  align = "center",
  children,
  className,
  ...props
}: React.ComponentProps<"section"> & { align?: "center" | "top" }) => (
  <section
    data-slot="onboarding-main"
    className={cn(
      "flex w-full min-w-0 scroll-pb-10 overflow-x-hidden overflow-y-auto mask-b-from-[calc(100%-2rem)] px-5 py-10 @4xl:w-1/2 @4xl:px-10",
      className,
    )}
    {...props}
  >
    <div
      className={cn(
        "mx-auto flex h-fit w-full max-w-110 flex-col",
        align === "center" ? "my-auto" : "pt-4",
      )}
    >
      {children}
    </div>
  </section>
);

/** Where a `PreviewWindow` stands, running off the page's edge. Hidden where there is no room. */
const OnboardingPreview = ({ children, className, ...props }: React.ComponentProps<"div">) => (
  <div
    aria-hidden="true"
    data-slot="onboarding-preview"
    className={cn(
      "pointer-events-none absolute inset-y-0 left-1/2 hidden w-272 mask-t-from-95% mask-b-from-60% mask-b-to-98% pt-14 pl-6 select-none @4xl:block",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);

const OnboardingHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="onboarding-header"
    className={cn("flex flex-col items-center text-center", className)}
    {...props}
  />
);

/** How far along it is, as one dash a step. */
const OnboardingSteps = ({ step, steps }: { step: number; steps: number }) => (
  <div data-slot="onboarding-steps" className="mb-4 flex gap-1">
    <span className="sr-only">
      Step {step} of {steps}
    </span>
    {Array.from({ length: steps }, (_, index) => (
      <span
        key={index}
        aria-hidden="true"
        className={cn(
          "h-0.75 w-4 rounded-full",
          index < step ? "bg-foreground" : "bg-foreground/12",
        )}
      />
    ))}
  </div>
);

const OnboardingTitle = ({ children, className, ...props }: React.ComponentProps<"h1">) => (
  <h1
    data-slot="onboarding-title"
    className={cn("text-2xl font-medium tracking-tight text-balance outline-none", className)}
    {...props}
  >
    {children}
  </h1>
);

const OnboardingDescription = ({ className, ...props }: React.ComponentProps<"p">) => (
  <p
    data-slot="onboarding-description"
    className={cn("mt-1.5 text-(length:--ui-text) text-balance text-muted-foreground", className)}
    {...props}
  />
);

/** The one field of a step, lit softly from behind unless `lit` is off. */
const OnboardingField = ({
  children,
  className,
  lit = true,
  ...props
}: React.ComponentProps<typeof InputGroup> & { lit?: boolean }) => (
  <div data-slot="onboarding-field" className={cn("relative isolate w-full", className)}>
    {lit ? (
      <span
        aria-hidden="true"
        className="absolute inset-x-0 -inset-y-3.5 -z-1 onboarding-glow rounded-full opacity-60 blur-2xl dark:opacity-35"
      />
    ) : null}
    <InputGroup variant="prominent" {...props}>
      {children}
    </InputGroup>
  </div>
);

const OnboardingSubmit = (props: React.ComponentProps<typeof InputGroupButton>) => (
  <InputGroupAddon align="inline-end">
    <InputGroupButton type="submit" variant="default" size="icon-sm" {...props}>
      <ArrowRightIcon />
    </InputGroupButton>
  </InputGroupAddon>
);

export {
  Onboarding,
  OnboardingDescription,
  OnboardingField,
  OnboardingHeader,
  OnboardingMain,
  OnboardingPreview,
  OnboardingSteps,
  OnboardingSubmit,
  OnboardingTitle,
};
