"use client";

import { useId, useRef } from "react";
import type { SyntheticEvent, ToggleEvent } from "react";
import { InfoIcon } from "lucide-react";

import type { Provenance } from "@repo/contract/crm/value-schema";

const PANEL_WIDTH = 320;
const VIEWPORT_MARGIN = 8;
const GAP = 4;
/** Room the panel usually needs below the trigger before it flips above. */
const PANEL_ROOM = 260;

const stop = (event: SyntheticEvent) => event.stopPropagation();

/** True when there is anything worth showing behind the affordance. */
export const hasProvenance = (provenance: Provenance | null): provenance is Provenance =>
  Boolean(
    provenance &&
    (provenance.evidence || provenance.reasoning || (provenance.sources?.length ?? 0) > 0),
  );

/**
 * A small "why" button that opens the cell's evidence, reasoning and sources. Uses the native
 * Popover API (top layer, light dismiss, Escape, focus order) positioned next to the trigger,
 * so it escapes the grid's clipping without a popover primitive.
 */
export const ProvenancePopover = ({
  label,
  provenance,
}: {
  label: string;
  provenance: Provenance;
}) => {
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const placePanel = (event: ToggleEvent<HTMLElement>) => {
    const trigger = triggerRef.current;
    if (event.newState !== "open" || !trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const { style } = event.currentTarget;
    const left = Math.min(rect.left, window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN);
    style.left = `${Math.max(VIEWPORT_MARGIN, left)}px`;
    const fitsBelow = rect.bottom + PANEL_ROOM < window.innerHeight;
    style.top = fitsBelow ? `${rect.bottom + GAP}px` : "auto";
    style.bottom = fitsBelow ? "auto" : `${window.innerHeight - rect.top + GAP}px`;
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={panelId}
        aria-label={`Why: ${label}`}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={stop}
        onKeyDown={stop}
      >
        <InfoIcon className="size-3.5" aria-hidden />
      </button>
      <section
        id={panelId}
        popover="auto"
        aria-label={`Evidence for ${label}`}
        className="inset-auto m-0 max-h-[60vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border bg-popover p-3 text-left text-sm text-popover-foreground shadow-md"
        onBeforeToggle={placePanel}
      >
        <div className="flex flex-col gap-3">
          {provenance.evidence ? (
            <blockquote className="border-l-2 pl-2 text-foreground italic">
              “{provenance.evidence}”
            </blockquote>
          ) : null}
          {provenance.reasoning ? (
            <p className="text-muted-foreground">{provenance.reasoning}</p>
          ) : null}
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
          {provenance.model || provenance.actor ? (
            <p className="text-xs text-muted-foreground">
              {[provenance.model, provenance.actor?.name].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
      </section>
    </>
  );
};
