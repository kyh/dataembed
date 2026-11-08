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
import { Input } from "@repo/ui/components/input";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useFieldContext } from "@repo/ui/lib/form-context";

type TextFieldProps = {
  label: React.ReactNode;
  /** e.g. "sr-only", when the placeholder already names the field. */
  labelClassName?: string;
  /** Shown under the input while it isn't showing an error. */
  description?: string;
  className?: string;
} & Omit<
  React.ComponentProps<typeof Input>,
  | "aria-describedby"
  | "aria-invalid"
  | "className"
  | "defaultValue"
  | "id"
  | "name"
  | "onBlur"
  | "onChange"
  | "onValueChange"
  | "value"
>;

/** A text input bound to its `form.AppField`, with its error once it was left invalid. */
export const TextField = ({
  label,
  labelClassName,
  description,
  className,
  ...inputProps
}: TextFieldProps) => {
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
        <Input
          id={id}
          name={field.name}
          value={field.state.value}
          onBlur={field.handleBlur}
          onChange={(event) => field.handleChange(event.target.value)}
          aria-describedby={isInvalid ? errorId : hintId}
          aria-invalid={isInvalid}
          {...inputProps}
        />
      </FieldContent>
      {showsDescription && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {isInvalid && <FieldError id={errorId} errors={toFieldErrors(field.state.meta.errors)} />}
    </Field>
  );
};
