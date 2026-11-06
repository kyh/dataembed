"use client";

import { ArrowRightIcon, CheckIcon } from "lucide-react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Icon } from "@repo/ui/components/icon";

import { Link, useHost, useMayCall } from "@repo/plugin-sdk/app";

import type { Step } from "./steps";
import { memberSteps, SETUP_PROCEDURE, setupSteps } from "./steps";

/** A step: a card that opens its page, marked Done once what it asks for is there. */
const StepCard = ({ step }: { step: Step }) => (
  <Link
    href={step.href}
    className="group flex flex-col gap-2 rounded-lg border bg-card p-4 text-left text-card-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    <div className="flex w-full items-center justify-between">
      <span className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon name={step.icon} className="size-4" />
      </span>
      {step.done ? (
        <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <CheckIcon className="size-3.5" />
          Done
        </span>
      ) : (
        <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      )}
    </div>
    <div>
      <p className="text-sm font-medium">{step.title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{step.description}</p>
    </div>
  </Link>
);

const StepCards = ({ steps }: { steps: readonly Step[] }) => (
  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
    {steps.map((step) => (
      <StepCard key={step.title} step={step} />
    ))}
  </div>
);

/**
 * An admin's steps. Whether AI is set up and whether a plugin is on are optional probes, not
 * prefetched: other panels may have them cached before this page hydrates, so they count only
 * once it has, or the hydrating render would differ from the server's.
 */
const SetupSteps = () => {
  const { orpc, slug } = useHost();
  const hydrated = useIsHydrated();
  const { dataSourceCount } = useSuspenseQuery(orpc.workspace.get.queryOptions({ input: {} })).data;
  const ai = useQuery({ ...orpc.ai.getSettings.queryOptions({ input: {} }), retry: false });
  const plugins = useQuery({ ...orpc.plugins.list.queryOptions({ input: {} }), retry: false });
  const pluginsOn = (plugins.data?.plugins ?? []).some(
    (plugin) => plugin.tier !== "core" && plugin.state !== "disabled",
  );
  return (
    <StepCards
      steps={setupSteps(slug, {
        aiReady: hydrated ? ai.data?.settings.ready : undefined,
        dataSourceCount,
        pluginsOn: hydrated && pluginsOn,
      })}
    />
  );
};

const MemberSteps = () => {
  const { orpc, slug } = useHost();
  const { objects } = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} })).data;
  return <StepCards steps={memberSteps(slug, objects[0])} />;
};

/**
 * The home page's "Get started" section, for the viewer's role: the setup steps for those who may
 * set the workspace up, the ways around it for the others. The role comes from `workspace.get`,
 * which the home page settles on the server, so both renders agree.
 */
export const GetStartedPanel = () =>
  useMayCall(SETUP_PROCEDURE) ? <SetupSteps /> : <MemberSteps />;
