"use client";

import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { Input } from "@repo/ui/components/input";
import { useFieldContext } from "@repo/ui/lib/form-context";

type NumberFieldProps = BoundFieldChrome &
  Omit<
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
    | "type"
    | "value"
  > & { inputClassName?: string };

/** A number input bound to its `form.AppField`, holding null while it's empty. */
export const NumberField = ({
  label,
  labelClassName,
  description,
  className,
  inputClassName,
  ...inputProps
}: NumberFieldProps) => {
  const field = useFieldContext<number | null>();

  return (
    <BoundField
      label={label}
      labelClassName={labelClassName}
      description={description}
      className={className}
      render={(bound) => (
        <Input
          {...bound}
          type="number"
          className={inputClassName}
          name={field.name}
          value={field.state.value ?? ""}
          onBlur={field.handleBlur}
          onChange={(event) => {
            const { valueAsNumber } = event.target;
            field.handleChange(Number.isNaN(valueAsNumber) ? null : valueAsNumber);
          }}
          {...inputProps}
        />
      )}
    />
  );
};
