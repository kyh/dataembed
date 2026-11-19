"use client";

import { Checkbox } from "@repo/ui/components/checkbox";
import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { useFieldContext } from "@repo/ui/lib/form-context";

interface CheckboxFieldProps extends BoundFieldChrome {
  disabled?: boolean;
}

/** A checkbox bound to its `form.AppField`, its label beside it. A click also marks it touched. */
export const CheckboxField = ({
  label,
  labelClassName,
  description,
  className,
  disabled,
}: CheckboxFieldProps) => {
  const field = useFieldContext<boolean>();

  return (
    <BoundField
      orientation="horizontal"
      label={label}
      labelClassName={labelClassName}
      description={description}
      className={className}
      render={(bound) => (
        <Checkbox
          {...bound}
          name={field.name}
          checked={field.state.value}
          disabled={disabled}
          onCheckedChange={(checked) => {
            field.handleChange(checked);
            field.handleBlur();
          }}
        />
      )}
    />
  );
};
