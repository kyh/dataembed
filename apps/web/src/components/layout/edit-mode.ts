"use client";

import { noop } from "@tanstack/react-query";
import { createAtom, useSelector } from "@tanstack/react-store";
import { useEffect, useId, useState } from "react";

import { useIsDesktop } from "#/hooks/use-is-desktop.ts";

/** What keeps a layout from being edited here: another layout's edit mode, or a screen below `md`. */
export type EditBlock = "elsewhere" | "narrow";

export type EditMode =
  | { blocked: EditBlock | null; kind: "viewing" }
  | { kind: "editing" }
  | { kind: "paused"; reason: EditBlock };

/** One editor's view of the facts. Holding edit mode without having started can't be said. */
export type EditFacts = { wide: boolean } & (
  | { holder: "none" | "other"; on: false }
  | { holder: "me" | "none" | "other"; on: true }
);

export type EditEvent = "start" | "stop" | "write";

type EditStep = { next: EditFacts; ok: true } | { ok: false; refusal: EditBlock | "not_editing" };

const blockOf = (facts: EditFacts) => {
  if (facts.holder === "other") {
    return "elsewhere" satisfies EditBlock | null;
  }

  return (facts.wide ? null : "narrow") satisfies EditBlock | null;
};

/** Started without the claim is editing: a page shown again, before it takes the claim back. */
export const editModeOf = (facts: EditFacts) => {
  const block = blockOf(facts);

  if (!facts.on) {
    return { blocked: block, kind: "viewing" } satisfies EditMode;
  }

  return (
    block === null ? { kind: "editing" } : { kind: "paused", reason: block }
  ) satisfies EditMode;
};

/** A write needs the claim held, not only `on`. */
export const editModeStep = (facts: EditFacts, event: EditEvent) => {
  switch (event) {
    case "start": {
      const block = blockOf(facts);

      return (
        block === null
          ? { next: { holder: "me", on: true, wide: facts.wide }, ok: true }
          : { ok: false, refusal: block }
      ) satisfies EditStep;
    }

    case "stop": {
      const holder = facts.holder === "other" ? "other" : "none";

      return { next: { holder, on: false, wide: facts.wide }, ok: true } satisfies EditStep;
    }

    case "write": {
      if (facts.holder === "other") {
        return { ok: false, refusal: "elsewhere" } satisfies EditStep;
      }

      if (facts.holder === "none") {
        return { ok: false, refusal: "not_editing" } satisfies EditStep;
      }

      return (
        facts.wide ? { next: facts, ok: true } : { ok: false, refusal: "narrow" }
      ) satisfies EditStep;
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Whether this editor holds the claim, and with it Escape: a narrow screen pauses it in place. */
export const ownsEditMode = (mode: EditMode) =>
  mode.kind === "editing" || (mode.kind === "paused" && mode.reason === "narrow");

const holder = createAtom<string | null>(null);

const claim = (editor: string) => {
  const held = holder.get();

  if (held !== null && held !== editor) {
    return false;
  }

  holder.set(editor);

  return true;
};

const release = (editor: string) => {
  if (holder.get() === editor) {
    holder.set(null);
  }
};

const sideOf = (editor: string, held: string | null) => {
  if (held === null) {
    return "none";
  }

  return held === editor ? "me" : "other";
};

const factsOf = (side: "me" | "none" | "other", on: boolean, wide: boolean) =>
  (side === "me" || on
    ? { holder: side, on: true, wide }
    : { holder: side, on: false, wide }) satisfies EditFacts;

export const useEditMode = () => {
  const editorId = useId();
  const wide = useIsDesktop();
  const held = useSelector(holder);
  const [on, setOn] = useState(false);
  const mode = editModeOf(factsOf(sideOf(editorId, held), on, wide));
  const owns = ownsEditMode(mode);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the app's one edit-mode claim (the store above): held while this editor owns edit mode and is shown, released when it unmounts or its page is hidden, which only a cleanup sees
  useEffect(() => {
    if (!owns || !claim(editorId)) {
      return noop;
    }

    return () => {
      release(editorId);
    };
  }, [owns, editorId]);

  const send = (event: EditEvent) => {
    const step = editModeStep(factsOf(sideOf(editorId, holder.get()), on, wide), event);

    if (step.ok) {
      if (step.next.holder === "me") {
        claim(editorId);
      } else {
        release(editorId);
      }

      setOn(step.next.on);
    }

    return step;
  };

  return { mode, send };
};
