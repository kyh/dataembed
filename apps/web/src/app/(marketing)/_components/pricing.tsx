"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";
import { Check } from "lucide-react";

import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

type BillingDuration = "monthly" | "annual";

type PricingTier = {
  id: string;
  cardClass: string;
  primaryTextColor: string;
  secondaryTextColor: string;
  featuresBorderColor: string;
  title: string;
  price: Record<BillingDuration, string>;
  suffix: Record<BillingDuration, string> | null;
  description: string;
  button: {
    text: string;
    variant: "muted" | "alternative";
    href: string;
    external?: boolean;
  };
  features: { text: string }[];
};

const pricingOptions: PricingTier[] = [
  {
    id: "Open Source",
    cardClass: "bg-base-900",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-500",
    featuresBorderColor: "bg-meshLightBlue",
    title: "Self-hosted",
    price: { monthly: "Free", annual: "Free" },
    suffix: null,
    description: "Deploy on your own infrastructure with full control over your data.",
    button: {
      text: "Get started",
      variant: "muted",
      href: "/docs/self-hosting",
    },
    features: [
      { text: "Unlimited searches" },
      { text: "Full source code access" },
      { text: "Self-hosted deployment" },
      { text: "Community support" },
    ],
  },
  {
    id: "Cloud",
    cardClass: "bg-base-800",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-400",
    featuresBorderColor: "bg-meshYellow",
    title: "Managed Cloud",
    price: { monthly: "$29", annual: "$24" },
    suffix: { monthly: "/month", annual: "/month, billed annually" },
    description: "Hosted for you, with higher limits and saved websets. Nothing to run yourself.",
    button: {
      text: "Get started",
      variant: "alternative",
      href: "/auth/register",
    },
    features: [
      { text: "Higher search limits" },
      { text: "Websets saved to your account" },
      { text: "CSV & JSON export" },
      { text: "Email support" },
    ],
  },
  {
    id: "Enterprise",
    cardClass: "bg-base-900 text-white",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-400",
    featuresBorderColor: "bg-meshMagenta",
    title: "Enterprise",
    price: { monthly: "Custom", annual: "Custom" },
    suffix: null,
    description: "Custom deployment with dedicated support and enterprise features.",
    button: {
      text: "Contact sales",
      variant: "muted",
      href: "https://x.com/kaiyuhsu",
      external: true,
    },
    features: [
      { text: "Unlimited searches" },
      { text: "Dedicated infrastructure" },
      { text: "SSO & audit logs" },
      { text: "Custom limits & terms" },
      { text: "Priority support & SLA" },
    ],
  },
];

const durations: { value: BillingDuration; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "annual", label: "Annual" },
];

export const Pricing = () => {
  const [duration, setDuration] = useState<BillingDuration>("monthly");

  return (
    <section id="pricing" className="scroll-mt-24">
      <Wrapper variant="standard" className="border-base-800 relative border-t pt-24 pb-8 lg:pt-32">
        <StripesBG
          variant="accent"
          className="clip-rect-inset absolute inset-0 -mx-px mt-auto hidden h-full p-20 lg:ml-auto lg:block lg:w-1/2"
        />
        <div className="max-w-md text-balance">
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            Choose your deployment option
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Start with our free open source version or use our managed cloud service. Enterprise
            options available for custom deployments.
          </Text>
          <div className="ring-base-800 bg-base-800 relative z-0 mx-auto mt-8 inline-flex w-fit justify-center gap-4 overflow-hidden rounded-full p-1.5 ring lg:mx-0">
            <div
              aria-hidden="true"
              className={`bg-base-900 absolute inset-0 w-1/2 rounded-full transition-transform duration-200 ease-in-out ${
                duration === "monthly" ? "translate-x-0" : "translate-x-full"
              }`}
            ></div>
            {durations.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={duration === option.value}
                onClick={() => setDuration(option.value)}
                className={`relative z-10 flex h-6 w-full items-center justify-center px-2 text-xs font-medium transition-colors duration-300 focus:outline-none ${
                  duration === option.value
                    ? "text-white"
                    : "text-base-200 hover:text-white focus:text-white"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </Wrapper>

      <div className="grid grid-cols-1 md:grid-cols-3">
        {pricingOptions.map((tier) => (
          <div key={tier.id} className={`flex flex-col p-4 ${tier.cardClass}`}>
            <div className={`bg-base-800 lg:top-25 lg:z-50 ${tier.cardClass}`}>
              <Text
                tag="h3"
                variant="textBase"
                className={`mt-5 font-medium ${tier.primaryTextColor}`}
              >
                {tier.title}
              </Text>
              <Text
                variant="textXL"
                className={`mt-8 flex items-baseline font-medium tracking-tighter ${tier.primaryTextColor}`}
              >
                <span>{tier.price[duration]}</span>
                {tier.suffix ? (
                  <span
                    className={`ml-1 text-sm font-normal tracking-normal ${tier.secondaryTextColor}`}
                  >
                    {tier.suffix[duration]}
                  </span>
                ) : null}
              </Text>
              <Text
                tag="p"
                variant="textSM"
                className={`mt-2 text-balance ${tier.secondaryTextColor}`}
              >
                {tier.description}
              </Text>
              <div className={`-mx-4 mt-4 h-1 ${tier.featuresBorderColor}`} />
              <Button
                className="mt-8 w-full"
                variant={tier.button.variant}
                size="sm"
                render={
                  tier.button.external ? (
                    <a href={tier.button.href} target="_blank" rel="noreferrer" />
                  ) : (
                    <Link href={tier.button.href} />
                  )
                }
                nativeButton={false}
              >
                {tier.button.text}
              </Button>
            </div>
            <div className="flex flex-1 flex-col justify-between">
              <div className="mt-4">
                <Text
                  tag="p"
                  variant="textXS"
                  className={`font-mono uppercase ${tier.secondaryTextColor}`}
                >
                  What's included
                </Text>
                <ul
                  className={`mt-4 flex flex-col gap-y-3 text-sm ${tier.primaryTextColor}`}
                  role="list"
                >
                  {tier.features.map((feature, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <Check className={`size-5 shrink-0 ${tier.secondaryTextColor}`} />
                      <span>{feature.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
