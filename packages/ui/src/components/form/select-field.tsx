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
import { ItemSelect } from "@repo/ui/components/item-select";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useFieldContext } from "@repo/ui/lib/form-context";

interface SelectFieldProps<Value extends string> {
  label: string;
  options: readonly { value: Value; label: string }[];
  placeholder?: string;
  /** Shown under the select while it isn't showing an error. */
  description?: string;
  disabled?: boolean;
  className?: string;
  /** The select's width when it shouldn't fill the field, e.g. "w-40". */
  triggerClassName?: string;
}

/**
 * A select bound to its `form.AppField`. A select has no blur of its own, so a choice also marks
 * the field touched.
 */
export const SelectField = <Value extends string>({
  label,
  options,
  placeholder,
  description,
  disabled,
  className,
  triggerClassName,
}: SelectFieldProps<Value>) => {
  const field = useFieldContext<Value>();
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;
  const showsDescription = description !== undefined && !isInvalid;
  const hintId = showsDescription ? descriptionId : undefined;

  return (
    <Field data-invalid={isInvalid} className={cn("gap-1", className)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <FieldContent>
        <ItemSelect
          id={id}
          className={cn("w-full", triggerClassName)}
          aria-describedby={isInvalid ? errorId : hintId}
          aria-invalid={isInvalid}
          disabled={disabled}
          items={options}
          name={field.name}
          placeholder={placeholder}
          value={field.state.value}
          onValueChange={(next) => {
            field.handleChange(next);
            field.handleBlur();
          }}
        />
      </FieldContent>
      {showsDescription && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {isInvalid && <FieldError id={errorId} errors={toFieldErrors(field.state.meta.errors)} />}
    </Field>
  );
};
