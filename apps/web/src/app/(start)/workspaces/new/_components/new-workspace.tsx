"use client";

import { FieldError } from "@repo/ui/components/field";
import { InputGroupInput } from "@repo/ui/components/input-group";
import { Logo } from "@repo/ui/components/logo";
import {
  Onboarding,
  OnboardingDescription,
  OnboardingField,
  OnboardingHeader,
  OnboardingMain,
  OnboardingPreview,
  OnboardingSubmit,
  OnboardingTitle,
} from "@repo/ui/components/onboarding";
import { useSelector } from "@tanstack/react-store";

import { AppPreview } from "#/components/views/app-preview.tsx";
import {
  NEW_WORKSPACE_DESCRIPTION,
  useCreateWorkspaceForm,
} from "#/components/workspace/create-workspace-form.tsx";
import { typedWorkspaceName } from "#/components/workspace/workspace-name.ts";

/**
 * The page a person without a workspace lands on (sign-up couldn't make theirs, or they left or
 * deleted every one): name one, and it opens, empty until a database is connected, or `next`
 * does, where the person was headed (a computer's pairing link).
 */
export const NewWorkspace = ({ next }: { next: string | null }) => {
  const create = useCreateWorkspaceForm(next);
  const { AppField, Subscribe } = create.form;
  const typed = useSelector(create.form.store, (state) => state.values.name);

  return (
    <Onboarding>
      <OnboardingMain aria-label="Name your workspace">
        <OnboardingHeader className="mb-7">
          <OnboardingTitle>Name your workspace</OnboardingTitle>
          <OnboardingDescription>{NEW_WORKSPACE_DESCRIPTION}</OnboardingDescription>
        </OnboardingHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void create.form.handleSubmit();
          }}
        >
          <AppField name="name" validators={{ onChange: typedWorkspaceName }}>
            {(field) => (
              <>
                <OnboardingField>
                  <InputGroupInput
                    aria-describedby="name-error"
                    aria-invalid={field.state.meta.errors.length > 0}
                    aria-label="Name"
                    autoComplete="off"
                    autoFocus
                    placeholder="Acme"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => {
                      field.handleChange(event.target.value);
                    }}
                  />
                  <Subscribe selector={(state) => state.canSubmit && !state.isDefaultValue}>
                    {(canCreate) => (
                      <OnboardingSubmit
                        aria-label="Create workspace"
                        disabled={!canCreate}
                        loading={create.busy}
                      />
                    )}
                  </Subscribe>
                </OnboardingField>
                <div id="name-error" className="flex min-h-5 justify-center">
                  <FieldError errors={field.state.meta.errors} />
                </div>
              </>
            )}
          </AppField>
          {create.error ? (
            <FieldError className="mx-auto w-fit">{create.error.message}</FieldError>
          ) : null}
        </form>
      </OnboardingMain>
      <OnboardingPreview>
        <AppPreview
          icon={typed.trim() === "" ? null : <Logo className="size-4" />}
          title={typed.trim()}
        />
      </OnboardingPreview>
    </Onboarding>
  );
};
