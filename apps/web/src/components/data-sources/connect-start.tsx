"use client";

import type { DemoSummary } from "@repo/contract/data-source/data-source-schema";
import { Icon } from "@repo/ui/components/icon";
import {
  Onboarding,
  OnboardingDescription,
  OnboardingHeader,
  OnboardingMain,
  OnboardingPreview,
  OnboardingSteps,
  OnboardingTitle,
} from "@repo/ui/components/onboarding";
import { useState } from "react";

import { AppPreview } from "#/components/views/app-preview.tsx";

import { ConnectChoice, useOpenConnectedSource } from "./connect-choice.tsx";
import { ConnectSourceDialog } from "./connect-source-dialog.tsx";

/** Home before there is any data: the first step, connecting some. Picking a view follows. */
export const ConnectStart = () => {
  const [connecting, setConnecting] = useState<{ pasted: string | null } | null>(null);
  const [looked, setLooked] = useState<DemoSummary | null>(null);
  const openConnected = useOpenConnectedSource();

  return (
    <Onboarding>
      <OnboardingMain aria-label="Connect your data">
        <OnboardingHeader className="mb-7">
          <OnboardingSteps step={1} steps={2} />
          <OnboardingTitle>Connect your data</OnboardingTitle>
          <OnboardingDescription>
            Your tables are read live, never copied. Next, you pick how to see them.
          </OnboardingDescription>
        </OnboardingHeader>
        <ConnectChoice
          step
          onConnect={(pasted) => {
            setConnecting({ pasted });
          }}
          onLook={setLooked}
        />
      </OnboardingMain>
      <OnboardingPreview>
        <AppPreview
          icon={looked ? <Icon name={looked.icon} className="size-4" /> : null}
          title={looked?.title ?? null}
        />
      </OnboardingPreview>
      <ConnectSourceDialog
        open={connecting !== null}
        pasted={connecting?.pasted ?? undefined}
        onOpenChange={(open) => {
          if (!open) {
            setConnecting(null);
          }
        }}
        onConnected={(source) => {
          void openConnected(source);
        }}
      />
    </Onboarding>
  );
};
