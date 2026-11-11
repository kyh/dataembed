"use client";

import { Button } from "@repo/ui/components/button";
import { useFormContext } from "@repo/ui/lib/form-context";

/** The form's submit, pending while it submits. Render it inside `<form.AppForm>`. */
export const SubmitButton = ({
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "loading" | "type">) => {
  const form = useFormContext();

  return (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(isSubmitting) => (
        <Button type="submit" loading={isSubmitting} {...props}>
          {children}
        </Button>
      )}
    </form.Subscribe>
  );
};
