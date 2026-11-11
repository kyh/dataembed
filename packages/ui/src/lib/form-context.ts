"use client";

import { createFormHookContexts } from "@tanstack/react-form";

/** Apart from form.ts, so the bound field components can read it without an import cycle. */
export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();
