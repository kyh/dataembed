"use client";

import { createFormHook } from "@tanstack/react-form";

import { SelectField } from "@repo/ui/components/form/select-field";
import { SubmitButton } from "@repo/ui/components/form/submit-button";
import { TextField } from "@repo/ui/components/form/text-field";
import { TextareaField } from "@repo/ui/components/form/textarea-field";
import { fieldContext, formContext } from "@repo/ui/lib/form-context";

/**
 * The form kit: `useAppForm` takes `useForm`'s options (validators may be zod schemas, as Standard
 * Schema), and its bound fields own their label, validation state and errors. `withForm` splits a
 * large form into typed pieces.
 */
export const { useAppForm, withForm } = createFormHook({
  fieldComponents: { SelectField, TextField, TextareaField },
  fieldContext,
  formComponents: { SubmitButton },
  formContext,
});
