"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import type { FieldEditorProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { Button } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { cn } from "cn";
import { useId, useRef, useState } from "react";
import type { ChangeEvent, FocusEvent, KeyboardEvent, MouseEvent, ReactNode } from "react";

import type {
  EditAction,
  EditSession,
  InputElement,
  InputKind,
  Notice,
  Saving,
} from "./edit-session.ts";
import { inputOf, step, VIEWING, viewOf } from "./edit-session.ts";

export const EDITOR_SURFACE =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive/50 aria-invalid:ring-2 aria-invalid:ring-destructive/20 aria-busy:text-muted-foreground";

type TextElement = HTMLInputElement | HTMLTextAreaElement;

const keepFocus = (event: MouseEvent) => {
  event.preventDefault();
};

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
  field,
  input,
  kind,
  onCommit,
  value,
}: FieldEditorProps & { input: InputElement; kind: InputKind }) => {
  const edit = { field, kind, value, viewer: useIsHydrated() };
  const [session, setSession] = useState<EditSession>(VIEWING);
  const inputRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const noticeId = useId();
  const { notice, text } = viewOf(session, edit);

  const element = () => inputRef.current ?? areaRef.current;

  const dispatch = (action: EditAction) => {
    setSession((current) => step(current, action, edit));
  };

  const clearPartTyped = () => {
    const node = element();

    if (node?.validity.badInput === true) {
      node.value = "";
    }
  };

  const save = async (saving: Saving) => {
    const result = await onCommit(saving.value);
    dispatch({ kind: "settled", result, save: saving });
  };

  const awaiting = "awaiting" in session ? session.awaiting : null;

  const leave = (badInput: boolean) => {
    const next = step(session, { badInput, kind: "leave" }, edit);
    setSession(next);

    if (next.kind === "saving" && next !== session && next !== awaiting) {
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
      const next = step(session, { badInput, kind: "discard" }, edit);

      if (next.kind === "focused") {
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

      if (step(session, { badInput, kind: "leave" }, edit).kind === "invalid") {
        leave(badInput);
      } else {
        event.currentTarget.blur();
      }
    }
  };

  const shared = {
    "aria-busy":
      session.kind === "saving" || (session.kind === "focused" && awaiting !== null) || undefined,
    "aria-describedby": notice.kind === "none" ? undefined : noticeId,
    "aria-invalid": notice.kind === "invalid" || undefined,
    "aria-label": field.label,
    onChange: (event: ChangeEvent<TextElement>) => {
      dispatch({
        badInput: event.currentTarget.validity.badInput,
        kind: "type",
        text: event.currentTarget.value,
      });
    },
    onFocus: () => {
      dispatch({ kind: "focus" });
    },
    onKeyDown,
    placeholder: "Empty",
    value: text,
  };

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
export const inlineEditor = (kind: InputKind) => {
  const input = inputOf(kind);

  const InlineEditor = (props: FieldEditorProps) => (
    <InlineInput {...props} input={input} kind={kind} />
  );

  return InlineEditor;
};
