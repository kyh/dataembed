"use client";

import { ButtonGroup } from "@repo/ui/components/button-group";
import type { BoundFieldChrome } from "@repo/ui/components/form/bound-field";
import { BoundField } from "@repo/ui/components/form/bound-field";
import { Input } from "@repo/ui/components/input";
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
    /** A button joined to the input's end, the two reading as one control. */
    attached?: React.ReactNode;
  };

/** A text input bound to its `form.AppField`, with its error once it was left invalid. */
export const TextField = ({
  label,
  labelClassName,
  description,
  className,
  attached,
  ...inputProps
}: TextFieldProps) => {
  const field = useFieldContext<string>();

  return (
    <BoundField
      label={label}
      labelClassName={labelClassName}
      description={description}
      className={className}
      render={(bound) => {
        const input = (
          <Input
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

        return attached === undefined ? (
          input
        ) : (
          <ButtonGroup className="w-full">
            {input}
            {attached}
          </ButtonGroup>
        );
      }}
    />
  );
};
