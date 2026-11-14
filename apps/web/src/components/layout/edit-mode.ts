"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";

import { useIsDesktop } from "./shell-aside-store";

/**
 * A layout's edit mode. One editor holds it at a time across the app (the sidebar and the page
 * each have one), so only one toolbar and one Escape handler are live; the claim is an external
 * store, so editors share it without a provider. Whether an editor started (`on`) is its own
 * state: a hidden page (Next keeps a left route in a hidden `Activity`) keeps `on` but not the
 * claim, and takes the claim back when shown, unless another editor has it by then.
 */

/** What keeps a layout from being edited here: another layout's edit mode, or a screen below `md`. */
export type EditBlock = "elsewhere" | "narrow";

export type EditMode =
  /** Customize starts it unless blocked. */
  | { blocked: EditBlock | null; kind: "viewing" }
  /** Frames, drag, every change. */
  | { kind: "editing" }
  /** Still in edit mode; the toolbar offers only Done. */
  | { kind: "paused"; reason: EditBlock };

/** One editor's view of the facts. Holding edit mode without having started can't be said. */
export type EditFacts = { wide: boolean } & (
  | { holder: "none" | "other"; on: false }
  | { holder: "me" | "none" | "other"; on: true }
);

export type EditEvent = "start" | "stop" | "write";

export type EditStep =
  | { next: EditFacts; ok: true }
  | { ok: false; refusal: EditBlock | "not_editing" };

/** Another layout's edit mode comes before a narrow screen. */
const blockOf = (facts: EditFacts): EditBlock | null => {
  if (facts.holder === "other") {
    return "elsewhere";
  }
  return facts.wide ? null : "narrow";
};

/** Started without the claim is editing: a page shown again, before it takes the claim back. */
export const editModeOf = (facts: EditFacts): EditMode => {
  const block = blockOf(facts);
  if (!facts.on) {
    return { blocked: block, kind: "viewing" };
  }
  return block === null ? { kind: "editing" } : { kind: "paused", reason: block };
};

/** A write needs the claim held, not only `on`. */
export const editModeStep = (facts: EditFacts, event: EditEvent): EditStep => {
  switch (event) {
    case "start": {
      const block = blockOf(facts);
      return block === null
        ? { next: { holder: "me", on: true, wide: facts.wide }, ok: true }
        : { ok: false, refusal: block };
    }
    case "stop": {
      const holder = facts.holder === "other" ? "other" : "none";
      return { next: { holder, on: false, wide: facts.wide }, ok: true };
    }
    case "write": {
      if (facts.holder === "other") {
        return { ok: false, refusal: "elsewhere" };
      }
      if (facts.holder === "none") {
        return { ok: false, refusal: "not_editing" };
      }
      return facts.wide ? { next: facts, ok: true } : { ok: false, refusal: "narrow" };
    }
    default: {
      return event satisfies never;
    }
  }
};

/** Whether this editor holds the claim, and with it Escape: a narrow screen pauses it in place. */
export const ownsEditMode = (mode: EditMode) =>
  mode.kind === "editing" || (mode.kind === "paused" && mode.reason === "narrow");

type Listener = () => void;

const listeners = new Set<Listener>();
let holder: string | null = null;

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether `editor` now holds edit mode; the holder may claim again. */
const claim = (editor: string) => {
  if (holder !== null && holder !== editor) {
    return false;
  }
  holder = editor;
  notify();
  return true;
};

/** Only the holder releases. */
const release = (editor: string) => {
  if (holder === editor) {
    holder = null;
    notify();
  }
};

const getHolder = () => holder;

// Nothing edits on the server: edit mode starts with a click.
const getServerHolder = () => null;

const sideOf = (editor: string, held: string | null) => {
  if (held === null) {
    return "none";
  }
  return held === editor ? "me" : "other";
};

const factsOf = (side: "me" | "none" | "other", on: boolean, wide: boolean): EditFacts =>
  side === "me" || on ? { holder: side, on: true, wide } : { holder: side, on: false, wide };

export const useEditMode = () => {
  const editorId = useId();
  const wide = useIsDesktop();
  const held = useSyncExternalStore(subscribe, getHolder, getServerHolder);
  const [on, setOn] = useState(false);
  const mode = editModeOf(factsOf(sideOf(editorId, held), on, wide));
  const owns = ownsEditMode(mode);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the app's one edit-mode claim (the store above): held while this editor owns edit mode and is shown, released when it unmounts or its page is hidden, which only a cleanup sees
  useEffect(() => {
    if (!owns || !claim(editorId)) {
      return;
    }
    return () => release(editorId);
  }, [owns, editorId]);

  // The live claim, not `on`, gates a write: Done releases it at once, so a drop that follows in
  // the same event finds edit mode over before React renders again.
  const send = (event: EditEvent): EditStep => {
    const step = editModeStep(factsOf(sideOf(editorId, holder), on, wide), event);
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
