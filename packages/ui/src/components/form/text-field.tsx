"use client";

import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { Input } from "@repo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@repo/ui/components/input-group";
import { useFieldContext } from "@repo/ui/lib/form-context";

type TextFieldProps = BoundFieldChrome &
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
    | "value"
  > & {
    /** Inside the input, at its end: a button. */
    endAddon?: React.ReactNode;
    /** Inside the input, before its text: an icon. */
    startAddon?: React.ReactNode;
  };

/** A text input bound to its `form.AppField`, with its error once it was left invalid. */
export const TextField = ({
  label,
  labelClassName,
  description,
  className,
  endAddon,
  startAddon,
  ...inputProps
}: TextFieldProps) => {
  const field = useFieldContext<string>();
  const grouped = endAddon !== undefined || startAddon !== undefined;
  const Control = grouped ? InputGroupInput : Input;

  return (
    <BoundField
      label={label}
      labelClassName={labelClassName}
      description={description}
      className={className}
      render={(bound) => {
        const input = (
          <Control
            {...bound}
            name={field.name}
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(event) => {
              field.handleChange(event.target.value);
            }}
            {...inputProps}
          />
        );

        return grouped ? (
          <InputGroup>
            {startAddon !== undefined && <InputGroupAddon>{startAddon}</InputGroupAddon>}
            {input}
            {endAddon !== undefined && (
              <InputGroupAddon align="inline-end">{endAddon}</InputGroupAddon>
            )}
          </InputGroup>
        ) : (
          input
        );
      }}
    />
  );
};
