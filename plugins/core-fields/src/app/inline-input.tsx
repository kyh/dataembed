"use client";

import { useId, useRef, useState } from "react";
import type {
  ChangeEvent,
  ComponentType,
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { cn } from "cn";
import { Button } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";

import type { FieldEditorProps } from "@repo/plugin-sdk/contributions/field-type-app";

import type {
  EditAction,
  EditSession,
  InputElement,
  InputKind,
  Notice,
  Saving,
} from "./edit-session";
import { inputOf, step, VIEWING, viewOf } from "./edit-session";

export const EDITOR_SURFACE =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive/50 aria-invalid:ring-2 aria-invalid:ring-destructive/20 aria-busy:text-muted-foreground";

type TextElement = HTMLInputElement | HTMLTextAreaElement;

// The field keeps its focus: a blur would save the draft the button is about to drop.
const keepFocus = (event: MouseEvent) => event.preventDefault();

const NoticeButton = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <Button variant="link" size="xs" className="h-auto p-0" onMouseDown={keepFocus} onClick={onClick}>
    {children}
  </Button>
);

const EditNotice = ({
  id,
  notice,
  onDiscard,
}: {
  id: string;
  notice: Notice;
  onDiscard: () => void;
}) => {
  switch (notice.kind) {
    case "none": {
      return null;
    }
    case "invalid": {
      return (
        <div id={id} className="flex flex-wrap items-center gap-x-2 px-2">
          <FieldError>{notice.reason}</FieldError>
          <NoticeButton onClick={onDiscard}>Revert</NoticeButton>
        </div>
      );
    }
    case "changed": {
      return (
        <div id={id} className="flex flex-wrap items-center gap-x-2 px-2">
          <p className="text-sm text-muted-foreground">
            Changed while you were typing. Enter keeps yours.
          </p>
          <NoticeButton onClick={onDiscard}>Use new value</NoticeButton>
        </div>
      );
    }
    default: {
      return notice satisfies never;
    }
  }
};

const InlineInput = ({
  attribute,
  input,
  kind,
  onCommit,
  value,
}: FieldEditorProps & { input: InputElement; kind: InputKind }) => {
  const field = { attribute, kind, value, viewer: useIsHydrated() };
  const [session, setSession] = useState<EditSession>(VIEWING);
  const inputRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const noticeId = useId();
  const { notice, text } = viewOf(session, field);

  const element = () => inputRef.current ?? areaRef.current;
  const dispatch = (action: EditAction) => setSession((current) => step(current, action, field));
  // A part-typed date reads as "": over an empty field no state changes to redraw it.
  const clearPartTyped = () => {
    const node = element();
    if (node?.validity.badInput) {
      node.value = "";
    }
  };
  const save = async (saving: Saving) => {
    const result = await onCommit(saving.value);
    dispatch({ kind: "settled", result, save: saving });
  };
  const running = session.kind === "focused" ? session.awaiting : session;
  // Decided from this render's session, so one leave makes at most one write: a refocused field
  // hands back the save already running.
  const leave = (badInput: boolean) => {
    const next = step(session, { badInput, kind: "leave" }, field);
    setSession(next);
    if (next.kind === "saving" && next !== running) {
      void save(next);
    }
  };
  const discard = () => {
    dispatch({ badInput: element()?.validity.badInput ?? false, kind: "discard" });
    clearPartTyped();
    element()?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<TextElement>) => {
    const { badInput } = event.currentTarget.validity;
    if (event.key === "Escape") {
      const next = step(session, { badInput, kind: "discard" }, field);
      if (next.kind === "focused") {
        // Dropping a draft stays in the field: a sheet around it mustn't step back too.
        event.stopPropagation();
        clearPartTyped();
        setSession(next);
      } else {
        event.currentTarget.blur();
      }
    } else if (
      event.key === "Enter" &&
      (input.element === "input" || event.metaKey || event.ctrlKey)
    ) {
      event.preventDefault();
      // Text that can't save keeps the focus to be fixed; otherwise the blur leaves and saves.
      if (step(session, { badInput, kind: "leave" }, field).kind === "invalid") {
        leave(badInput);
      } else {
        event.currentTarget.blur();
      }
    }
  };

  const shared = {
    "aria-busy": running?.kind === "saving" || undefined,
    "aria-describedby": notice.kind === "none" ? undefined : noticeId,
    "aria-invalid": notice.kind === "invalid" || undefined,
    "aria-label": attribute.label,
    onChange: (event: ChangeEvent<TextElement>) =>
      dispatch({
        badInput: event.currentTarget.validity.badInput,
        kind: "type",
        text: event.currentTarget.value,
      }),
    onFocus: () => dispatch({ kind: "focus" }),
    onKeyDown,
    placeholder: "Empty",
    value: text,
  };
  // Focus moving to the notice's button is still in the edit: leaving there would decide (and
  // save) before the button could offer its choice.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const to = event.relatedTarget;
    if (!(to instanceof Node && event.currentTarget.contains(to))) {
      leave(element()?.validity.badInput ?? false);
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-1" onBlur={onBlur}>
      {input.element === "textarea" ? (
        <textarea
          ref={areaRef}
          {...shared}
          className={cn(EDITOR_SURFACE, "field-sizing-content min-h-8 resize-none")}
        />
      ) : (
        <input
          ref={inputRef}
          {...shared}
          type={input.type}
          inputMode={input.inputMode}
          className={cn(EDITOR_SURFACE, "h-8 placeholder:text-muted-foreground/60")}
        />
      )}
      <EditNotice id={noticeId} notice={notice} onDiscard={discard} />
    </div>
  );
};

/** A record field's editor for a type edited as text: it saves when the person leaves it. */
export const inlineEditor = (kind: InputKind): ComponentType<FieldEditorProps> => {
  const input = inputOf(kind);
  const InlineEditor = (props: FieldEditorProps) => (
    <InlineInput {...props} input={input} kind={kind} />
  );
  return InlineEditor;
};
