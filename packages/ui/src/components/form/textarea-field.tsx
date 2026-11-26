"use client";

import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { Textarea } from "@repo/ui/components/textarea";
import { useFieldContext } from "@repo/ui/lib/form-context";
import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";

type TextareaFieldProps = BoundFieldChrome & {
  /** ⌘/Ctrl+Enter submits the form, as the Enter key does in a one-line field. */
  submitOnModEnter?: boolean;
  /** The textarea's own classes, e.g. its height: "min-h-24 resize-y". */
  textareaClassName?: string;
} & Omit<
    React.ComponentProps<typeof Textarea>,
    | "aria-describedby"
    | "aria-invalid"
    | "className"
    | "defaultValue"
    | "id"
    | "name"
    | "onBlur"
    | "onChange"
    | "value"
  >;

/** A textarea bound to its `form.AppField`, with its error once it was left invalid. */
export const TextareaField = ({
  label,
  labelClassName,
  description,
  className,
  submitOnModEnter = false,
  textareaClassName,
  onKeyDown,
  ...textareaProps
}: TextareaFieldProps) => {
  const field = useFieldContext<string>();

  return (
    <BoundField
      label={label}
      labelClassName={labelClassName}
      description={description}
      className={className}
      render={(bound) => (
        <Textarea
          {...bound}
          name={field.name}
          value={field.state.value}
          onBlur={field.handleBlur}
          onChange={(event) => {
            field.handleChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (submitOnModEnter && matchesKeyboardEvent(event.nativeEvent, "Mod+Enter")) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }

            onKeyDown?.(event);
          }}
          className={textareaClassName}
          {...textareaProps}
        />
      )}
    />
  );
};
