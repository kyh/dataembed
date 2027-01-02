"use client";

import type { DataObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { buttonVariants } from "@repo/ui/components/button";
import { ItemSelect } from "@repo/ui/components/item-select";
import {
  Onboarding,
  OnboardingDescription,
  OnboardingHeader,
  OnboardingMain,
  OnboardingPreview,
  OnboardingSteps,
  OnboardingTitle,
} from "@repo/ui/components/onboarding";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useAskCopilot } from "#/components/chat-bar/use-ask-copilot.ts";
import { orpc } from "#/orpc/client.ts";

import { AppPreview } from "./app-preview.tsx";
import { bestViews } from "./best-views.ts";
import { CHOICE_ROW, ChoiceFace, ChoiceItem, ChoiceList } from "./choice-list.tsx";
import { DATA_PARAM, startingHref, STEP_PARAM, viewsHref } from "./data-param.ts";
import { useViews } from "./use-views.ts";
import type { ViewChoice } from "./use-views.ts";
import { ViewPick } from "./view-pick.tsx";
import { usePreviewSource, ViewPreview } from "./view-preview.tsx";

const focusTitle = (title: HTMLHeadingElement | null) => {
  title?.focus({ preventScroll: true });
};

const ASK = { icon: "sparkles", id: "ask", sketch: "ask", title: "Describe your own" };

const MORE_ROW =
  "flex w-full items-center justify-center gap-1.5 px-3.5 py-2.5 text-(length:--ui-text) text-muted-foreground transition-colors duration-120 outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset";

const DataPick = ({
  listed,
  object,
  onPick,
}: {
  listed: readonly DataObject[];
  object: DataObject | null;
  onPick: (slug: string) => void;
}) => {
  const workspace = useWorkspaceSlug();
  const mayConnect = useMayCall(["dataSources", "connect"]);

  return (
    <div className="mt-4 flex w-full min-w-0 items-center justify-center gap-1.5">
      {object ? (
        <ItemSelect
          aria-label="Data"
          alignItemWithTrigger={false}
          className="min-w-0"
          items={listed.map(({ labelPlural, slug }) => ({ label: labelPlural, value: slug }))}
          value={object.slug}
          onValueChange={onPick}
        />
      ) : null}
      {mayConnect ? (
        <Link
          href={settingsHref(workspace, "data-sources")}
          className={buttonVariants({ className: "shrink-0", variant: "ghost" })}
        >
          Data sources
        </Link>
      ) : null}
    </div>
  );
};

const AskChoice = ({
  looked,
  noun,
  onLook,
}: {
  looked: boolean;
  noun: string;
  onLook: () => void;
}) => {
  const ask = useAskCopilot();

  return ask ? (
    <ChoiceItem looked={looked} onLook={onLook}>
      <button
        type="button"
        className={CHOICE_ROW}
        onClick={() => {
          ask(`Build me a view of ${noun} that shows `);
        }}
      >
        <ChoiceFace
          description="Say what you want to see, and the copilot builds it."
          icon={ASK.icon}
          title={ASK.title}
        />
      </button>
    </ChoiceItem>
  ) : null;
};

const ViewChoices = ({
  creating,
  looked,
  noun,
  offered,
  onLook,
}: {
  creating: boolean;
  looked: string;
  noun: string;
  offered: readonly ViewChoice[];
  onLook: (id: string | null) => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const { best, more } = bestViews(offered);

  const row = (choice: ViewChoice) => (
    <ChoiceItem
      key={choice.id}
      looked={choice.id === looked}
      onLook={() => {
        onLook(choice.id);
      }}
    >
      <ViewPick choice={choice} className={CHOICE_ROW} disabled={creating}>
        <ChoiceFace
          description={choice.description}
          icon={choice.icon}
          pending={"making" in choice && choice.making}
          title={choice.title}
        />
      </ViewPick>
    </ChoiceItem>
  );

  return (
    <ChoiceList label="Views">
      {best.map(row)}
      <AskChoice
        looked={looked === ASK.id}
        noun={noun}
        onLook={() => {
          onLook(ASK.id);
        }}
      />
      {more.length > 0 ? (
        <li>
          <button
            type="button"
            aria-expanded={expanded}
            className={MORE_ROW}
            onClick={() => {
              setExpanded(!expanded);
              onLook(null);
            }}
          >
            {expanded ? "Fewer views" : `${String(more.length)} more views`}
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 transition-transform duration-200",
                expanded && "rotate-180",
              )}
            />
          </button>
        </li>
      ) : null}
      {expanded ? more.map(row) : null}
    </ChoiceList>
  );
};

/** Home with the page alone: what to look at, then how. Only views that fit the data show. */
export const ViewGallery = () => {
  const workspace = useWorkspaceSlug();
  const params = useSearchParams();
  const requested = params.get(DATA_PARAM);
  const starting = params.has(STEP_PARAM);
  const [looked, setLooked] = useState<string | null>(null);

  const listed = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace } }),
  ).data.objects.filter(isListed);

  const object = listed.find(({ slug }) => slug === requested) ?? listed[0] ?? null;
  const { choices, creating, editor, error } = useViews(object?.slug ?? null);
  const offered = [...(choices ?? []), ...(editor ? [editor] : [])];
  const shown = [...offered, ASK].find(({ id }) => id === looked) ?? offered[0] ?? ASK;
  const source = usePreviewSource(object?.slug ?? null);
  const loading = choices === null && !error && object !== null;

  return (
    <Onboarding>
      <OnboardingMain align="top" aria-label="Pick a view">
        <OnboardingHeader className="mb-6">
          {starting ? <OnboardingSteps step={2} steps={2} /> : null}
          <OnboardingTitle ref={starting ? focusTitle : undefined} tabIndex={-1}>
            Pick a view
          </OnboardingTitle>
          <OnboardingDescription>
            Change the view or the data any time, from the chat bar.
          </OnboardingDescription>
          <DataPick
            listed={listed}
            object={object}
            onPick={(slug) => {
              const href = starting ? startingHref : viewsHref;
              window.history.replaceState(null, "", href(workspace, slug));
            }}
          />
        </OnboardingHeader>
        {error ? (
          <p
            role="alert"
            className="mb-4 text-center text-(length:--ui-text) text-muted-foreground"
          >
            {error.message}
          </p>
        ) : null}
        {loading ? (
          <Skeleton className="h-96 rounded-card" />
        ) : (
          <ViewChoices
            creating={creating}
            looked={shown.id}
            noun={object?.labelPlural ?? "my data"}
            offered={offered}
            onLook={setLooked}
          />
        )}
      </OnboardingMain>
      <OnboardingPreview>
        {loading ? (
          <AppPreview icon={null} title={null} />
        ) : (
          <ViewPreview key={shown.id} choice={shown} source={source} />
        )}
      </OnboardingPreview>
    </Onboarding>
  );
};
