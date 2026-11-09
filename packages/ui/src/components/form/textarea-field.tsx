"use client";

import { useId } from "react";

import { cn } from "cn";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@repo/ui/components/field";
import { Textarea } from "@repo/ui/components/textarea";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useFieldContext } from "@repo/ui/lib/form-context";

type TextareaFieldProps = {
  label: React.ReactNode;
  /** e.g. "sr-only", when the placeholder already names the field. */
  labelClassName?: string;
  /** Shown under the textarea while it isn't showing an error. */
  description?: React.ReactNode;
  className?: string;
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
  textareaClassName,
  ...textareaProps
}: TextareaFieldProps) => {
  const field = useFieldContext<string>();
  // Not the field's name: two forms on one page may share one.
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;
  const showsDescription = description !== undefined && !isInvalid;
  const hintId = showsDescription ? descriptionId : undefined;

  return (
    <Field data-invalid={isInvalid} className={cn("gap-1", className)}>
      <FieldLabel htmlFor={id} className={labelClassName}>
        {label}
      </FieldLabel>
      <FieldContent>
        <Textarea
          id={id}
          name={field.name}
          value={field.state.value}
          onBlur={field.handleBlur}
          onChange={(event) => field.handleChange(event.target.value)}
          className={textareaClassName}
          aria-describedby={isInvalid ? errorId : hintId}
          aria-invalid={isInvalid}
          {...textareaProps}
        />
      </FieldContent>
      {showsDescription && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {isInvalid && <FieldError id={errorId} errors={toFieldErrors(field.state.meta.errors)} />}
    </Field>
  );
};
