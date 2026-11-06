"use client";

import type { SyntheticEvent } from "react";
import { InfoIcon } from "lucide-react";

import type { Provenance } from "@repo/contract/crm/value-schema";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

const stop = (event: SyntheticEvent) => event.stopPropagation();

/** Who set a value by hand (a person, an agent) rather than the model; null for the model's. */
const setByHand = (provenance: Provenance) =>
  provenance.actor && provenance.actor.type !== "plugin" ? provenance.actor : null;

/** True when there is anything worth showing behind the affordance. */
export const hasProvenance = (provenance: Provenance | null): provenance is Provenance =>
  Boolean(
    provenance &&
    (provenance.evidence ||
      provenance.reasoning ||
      (provenance.sources?.length ?? 0) > 0 ||
      setByHand(provenance)),
  );

/** Who wrote the value: "Set by Ada — re-running replaces it" for one set by hand. */
const ProvenanceFooter = ({ provenance }: { provenance: Provenance }) => {
  const hand = setByHand(provenance);
  if (hand) {
    return (
      <p className="text-xs text-muted-foreground">Set by {hand.name} — re-running replaces it</p>
    );
  }
  return provenance.model || provenance.actor ? (
    <p className="text-xs text-muted-foreground">
      {[provenance.model, provenance.actor?.name].filter(Boolean).join(" · ")}
    </p>
  ) : null;
};

/** A value's evidence, reasoning and sources, and who wrote it (in the popover, and the evidence tab). */
export const ProvenanceDetails = ({ provenance }: { provenance: Provenance }) => (
  <>
    {provenance.evidence ? (
      <blockquote className="border-l-2 pl-2 text-foreground italic">
        “{provenance.evidence}”
      </blockquote>
    ) : null}
    {provenance.reasoning ? <p className="text-muted-foreground">{provenance.reasoning}</p> : null}
    {provenance.sources && provenance.sources.length > 0 ? (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">Sources</p>
        <ul className="flex flex-col gap-1">
          {provenance.sources.map((source) => (
            <li key={source.url} className="truncate">
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline-offset-2 hover:underline"
              >
                {source.title ?? source.url}
              </a>
            </li>
          ))}
        </ul>
      </div>
    ) : null}
    <ProvenanceFooter provenance={provenance} />
  </>
);

/** A small "why" button that opens the cell's evidence, reasoning and sources. */
export const ProvenancePopover = ({
  label,
  provenance,
}: {
  label: string;
  provenance: Provenance;
}) => (
  <Popover>
    <PopoverTrigger
      aria-label={`Why: ${label}`}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={stop}
      onKeyDown={stop}
    >
      <InfoIcon className="size-3.5" aria-hidden />
    </PopoverTrigger>
    <PopoverContent
      align="start"
      aria-label={`Evidence for ${label}`}
      className="max-h-[60vh] w-80 gap-3 overflow-y-auto"
    >
      <ProvenanceDetails provenance={provenance} />
    </PopoverContent>
  </Popover>
);
