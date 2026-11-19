"use client";

import { cn } from "cn";
import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { ItemSelect } from "@repo/ui/components/item-select";
import { useFieldContext } from "@repo/ui/lib/form-context";

interface SelectFieldProps<Value extends string> extends Omit<BoundFieldChrome, "labelClassName"> {
  options: readonly { value: Value; label: string }[];
  placeholder?: string;
  disabled?: boolean;
  /** The select's width when it shouldn't fill the field, e.g. "w-40". */
  triggerClassName?: string;
}

/**
 * A select bound to its `form.AppField`, holding null until a choice. A select has no blur of its
 * own, so a choice also marks the field touched.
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
  const field = useFieldContext<Value | null>();

  return (
    <BoundField
      label={label}
      description={description}
      className={className}
      render={(bound) => (
        <ItemSelect
          {...bound}
          className={cn("w-full", triggerClassName)}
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
      )}
    />
  );
};
