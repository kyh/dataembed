"use client";

import { isListed } from "@repo/contract/object/object-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { buttonVariants } from "@repo/ui/components/button";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";
import { DatabaseIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useAskCopilot } from "#/components/chat-bar/use-ask-copilot.ts";
import { orpc } from "#/orpc/client.ts";

import { CHOICE_TILE, ChoiceFace } from "./choice-tile.tsx";
import { DATA_PARAM, viewsHref } from "./data-param.ts";
import { useViews } from "./use-views.ts";
import { ViewPick } from "./view-pick.tsx";
import { ViewSketch } from "./view-sketch.tsx";

const GRID = "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3";

const LOADING = ["a", "b", "c", "d", "e", "f"];

/** Home with the page alone: what to look at, then how. Only views that fit the data show. */
export const ViewGallery = () => {
  const workspace = useWorkspaceSlug();
  const requested = useSearchParams().get(DATA_PARAM);
  const ask = useAskCopilot();
  const mayConnect = useMayCall(["dataSources", "connect"]);

  const listed = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace } }),
  ).data.objects.filter(isListed);

  const object = listed.find(({ slug }) => slug === requested) ?? listed[0] ?? null;
  const { choices, creating, editor, error } = useViews(object?.slug ?? null);

  const noun = object?.labelPlural ?? "my data";

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10 md:px-8 md:py-16">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-60 flex-1">
          <h1 className="text-xl leading-7 font-[600] tracking-[-0.025em]">Pick a view</h1>
          <p className="mt-0.5 text-(length:--ui-text) text-muted-foreground">
            Change the data or the view any time, from the chat bar.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {object ? (
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="text-(length:--ui-text) text-muted-foreground">
                Data
              </span>
              <ItemSelect
                aria-label="Data"
                alignItemWithTrigger={false}
                items={listed.map(({ labelPlural, slug }) => ({ label: labelPlural, value: slug }))}
                value={object.slug}
                onValueChange={(slug) => {
                  window.history.replaceState(null, "", viewsHref(workspace, slug));
                }}
              />
            </div>
          ) : null}
          {mayConnect ? (
            <Link
              href={settingsHref(workspace, "data-sources")}
              className={buttonVariants({ variant: "secondary" })}
            >
              <DatabaseIcon />
              Data sources
            </Link>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-(length:--ui-text) text-muted-foreground">
          {error.message}
        </p>
      ) : null}
      <ul className={GRID}>
        {choices === null && !error && object !== null
          ? LOADING.map((id) => (
              <li key={id}>
                <Skeleton className="h-44 rounded-card" />
              </li>
            ))
          : [...(choices ?? []), ...(editor ? [editor] : [])].map((choice) => (
              <li key={choice.id}>
                <ViewPick choice={choice} className={CHOICE_TILE} disabled={creating}>
                  <ChoiceFace
                    description={choice.description}
                    icon={choice.icon}
                    pending={"making" in choice && choice.making}
                    picture={<ViewSketch icon={choice.icon} of={choice.sketch} />}
                    title={choice.title}
                  />
                </ViewPick>
              </li>
            ))}
        {ask ? (
          <li>
            <button
              type="button"
              className={CHOICE_TILE}
              onClick={() => {
                ask(`Build me a view of ${noun} that shows `);
              }}
            >
              <ChoiceFace
                description="Say what you want to see, and the copilot builds it."
                icon="sparkles"
                picture={<ViewSketch icon="sparkles" of="ask" />}
                title="Describe your own"
              />
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
};
