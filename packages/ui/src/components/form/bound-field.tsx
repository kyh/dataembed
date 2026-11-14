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
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useFieldContext } from "@repo/ui/lib/form-context";

/** A field shows its error once it was left invalid, not while it's first being filled in. */
export const showsError = (meta: { isTouched: boolean; isValid: boolean }) =>
  meta.isTouched && !meta.isValid;

/** What the control spreads to point at its label and at the hint or error under it. */
export interface BoundControlProps {
  "aria-describedby": string | undefined;
  "aria-invalid": boolean;
  id: string;
}

export interface BoundFieldChrome {
  className?: string;
  /** Shown under the control while it isn't showing an error. */
  description?: React.ReactNode;
  label: React.ReactNode;
  /** e.g. "sr-only", when the placeholder already names the field. */
  labelClassName?: string;
}

/**
 * A `form.AppField`'s label, hint and error, around the control it renders: under the label, or
 * `horizontal` before it (a checkbox).
 */
export const BoundField = ({
  className,
  description,
  label,
  labelClassName,
  orientation = "vertical",
  render,
}: BoundFieldChrome & {
  orientation?: "horizontal" | "vertical";
  render: (props: BoundControlProps) => React.ReactNode;
}) => {
  const { state } = useFieldContext<unknown>();
  // Not the field's name: two forms on one page may share one.
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const invalid = showsError(state.meta);
  const showsDescription = description !== undefined && !invalid;
  const hintId = showsDescription ? descriptionId : undefined;
  const control = render({
    "aria-describedby": invalid ? errorId : hintId,
    "aria-invalid": invalid,
    id,
  });
  const fieldLabel = (
    <FieldLabel htmlFor={id} className={labelClassName}>
      {label}
    </FieldLabel>
  );
  const notes = (
    <>
      {showsDescription && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
      {invalid && <FieldError id={errorId} errors={toFieldErrors(state.meta.errors)} />}
    </>
  );

  return orientation === "horizontal" ? (
    <Field orientation="horizontal" data-invalid={invalid} className={className}>
      {control}
      <FieldContent>
        {fieldLabel}
        {notes}
      </FieldContent>
    </Field>
  ) : (
    <Field data-invalid={invalid} className={cn("gap-1", className)}>
      {fieldLabel}
      <FieldContent>{control}</FieldContent>
      {notes}
    </Field>
  );
};
