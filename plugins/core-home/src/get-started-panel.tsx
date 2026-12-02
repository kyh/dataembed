"use client";

import { isListed } from "@repo/contract/object/object-schema";
import { Link, useHost, useMayCall, useObjects } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { tileVariants } from "@repo/ui/components/tile";
import { useSuspenseQuery } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";

import type { Step } from "./steps.ts";
import { memberSteps, SETUP_PROCEDURE, setupSteps } from "./steps.ts";

const StepCard = ({ step }: { step: Step }) => (
  <Link
    href={step.href}
    className={tileVariants({ className: "flex-col items-start gap-3 p-4 text-left" })}
  >
    <div className="min-w-0 flex-1">
      <p className="flex items-center gap-1.5 text-(length:--ui-text) font-medium">
        <Icon name={step.icon} className="size-3.5 shrink-0 text-subtle-foreground" />
        {step.title}
      </p>
      <p className="mt-1 text-xs leading-normal text-muted-foreground">{step.description}</p>
    </div>
    {step.done === true ? (
      <span className="flex h-7 items-center gap-1 text-xs font-medium text-muted-foreground touch:h-(--control)">
        <CheckIcon className="size-3.5" />
        Done
      </span>
    ) : (
      <span className="flex h-7 items-center rounded-md border border-input bg-background px-2.5 text-(length:--ui-text) font-medium transition-colors duration-150 group-hover/tile:border-foreground/25 touch:h-(--control)">
        {step.action}
      </span>
    )}
  </Link>
);

const StepCards = ({ steps }: { steps: readonly Step[] }) => (
  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
    {steps.map((step) => (
      <StepCard key={step.title} step={step} />
    ))}
  </div>
);

const SetupSteps = () => {
  const { orpc, slug } = useHost();

  const summary = useSuspenseQuery(
    orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
  ).data;

  return <StepCards steps={setupSteps(slug, { ownDatabase: summary.ownDataSourceCount > 0 })} />;
};

const MemberSteps = () => {
  const { slug } = useHost();
  const objects = useObjects();

  return <StepCards steps={memberSteps(slug, objects.find(isListed))} />;
};

export const GetStartedPanel = () =>
  useMayCall(SETUP_PROCEDURE) ? <SetupSteps /> : <MemberSteps />;
