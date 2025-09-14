"use client";

import React, { useEffect } from "react";
import { Check } from "lucide-react";

import { Button } from "./button";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const pricingOptions = [
  {
    id: "Play",
    cardClass: "bg-base-900",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-500",
    featuresBorderColor: "bg-meshLightBlue",
    title: "Lorem ipsum",
    monthly: "$0",
    annual: "$0",
    description:
      "Dolor sit amet consectetur adipiscing elit sed do eiusmod tempor.",
    button: {
      text: "Lorem ipsum",
      variant: "muted",
    },
    features: [
      { text: "Lorem ipsum dolor sit" },
      { text: "Amet consectetur adipiscing" },
      { text: "Elit sed do eiusmod" },
    ],
  },
  {
    id: "Studio",
    cardClass: "bg-base-800",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-400",
    featuresBorderColor: "bg-meshYellow",
    title: "Ut enim ad",
    monthly: "$99.00",
    annual: "$79.00",
    description:
      "Minim veniam quis nostrud exercitation ullamco laboris nisi ut.",
    button: {
      text: "Ut enim ad",
      variant: "alternative",
    },
    features: [
      { text: "Aliquip ex ea commodo" },
      { text: "Consequat duis aute" },
      { text: "Irire dolor in reprehenderit" },
      { text: "In voluptate velit esse" },
      { text: "Cillum dolore eu fugiat" },
    ],
  },
  {
    id: "Blackbox",
    cardClass: "bg-base-900 text-white",
    primaryTextColor: "text-white",
    secondaryTextColor: "text-base-400",
    featuresBorderColor: "bg-meshMagenta",
    title: "Reprehenderit",
    monthly: "Custom",
    annual: "Custom",
    description:
      "In voluptate velit esse cillum dolore eu fugiat nulla pariatur.",
    button: {
      text: "Reprehenderit",
      variant: "muted",
    },
    features: [
      { text: "Excepteur sint occaecat" },
      { text: "Cupidatat non proident" },
      { text: "Sunt in culpa qui" },
      { text: "Officia deserunt mollit" },
      { text: "Anim id est laborum" },
    ],
  },
];

export const Pricing = () => {
  useEffect(() => {
    // Initialize vanilla JS pricing toggle functionality
    const monthlyBtn = document.getElementById("monthly-btn");
    const annualBtn = document.getElementById("annual-btn");
    const toggleSlider = document.getElementById("toggle-slider");
    const pricingAmounts = document.querySelectorAll(".pricing-amount");
    const monthlyTexts = document.querySelectorAll(".monthly-text");
    const annualTexts = document.querySelectorAll(".annual-text");

    // accent state is monthly
    let currentDuration = "monthly";

    // Function to update UI based on selected duration
    function updatePricingUI(duration: string) {
      // Update toggle slider position
      if (duration === "monthly") {
        if (toggleSlider) {
          toggleSlider.style.transform = "translateX(0)";
        }
        if (monthlyBtn) {
          monthlyBtn.classList.add("text-white");
          monthlyBtn.classList.remove(
            "focus:text-base-200",
            "hover:text-base-200",
          );
          monthlyBtn.setAttribute("aria-pressed", "true");
        }
        if (annualBtn) {
          annualBtn.classList.remove("text-white");
          annualBtn.classList.add(
            "text-base-200",
            "hover:text-white",
            "focus:text-white",
          );
          annualBtn.setAttribute("aria-pressed", "false");
        }
      } else {
        if (toggleSlider) {
          toggleSlider.style.transform = "translateX(100%)";
        }
        if (annualBtn) {
          annualBtn.classList.add("text-white");
          annualBtn.classList.remove(
            "focus:text-base-200",
            "hover:text-base-200",
          );
          annualBtn.setAttribute("aria-pressed", "true");
        }
        if (monthlyBtn) {
          monthlyBtn.classList.remove("text-white");
          monthlyBtn.classList.add(
            "text-base-200",
            "hover:text-white",
            "focus:text-white",
          );
          monthlyBtn.setAttribute("aria-pressed", "false");
        }
      }

      // Update pricing text
      pricingAmounts.forEach((amount) => {
        const element = amount as HTMLElement;
        element.textContent =
          element.dataset[duration as keyof DOMStringMap] || "";
      });

      // Show/hide appropriate text
      if (duration === "monthly") {
        monthlyTexts.forEach((text) => {
          const element = text as HTMLElement;
          element.style.display = "inline";
        });
        annualTexts.forEach((text) => {
          const element = text as HTMLElement;
          element.style.display = "none";
        });
      } else {
        monthlyTexts.forEach((text) => {
          const element = text as HTMLElement;
          element.style.display = "none";
        });
        annualTexts.forEach((text) => {
          const element = text as HTMLElement;
          element.style.display = "inline";
        });
      }

      // Update current duration
      currentDuration = duration;
    }

    // Add event listeners to buttons
    if (monthlyBtn) {
      monthlyBtn.addEventListener("click", function () {
        updatePricingUI("monthly");
      });
    }
    if (annualBtn) {
      annualBtn.addEventListener("click", function () {
        updatePricingUI("annual");
      });
    }

    // Initialize UI
    updatePricingUI(currentDuration);
  }, []);

  return (
    <section>
      <Wrapper
        variant="standard"
        className="border-base-800 relative border-t pt-24 pb-8 lg:pt-32"
      >
        <StripesBG
          variant="accent"
          className="clip-rect-inset absolute inset-0 -mx-px mt-auto hidden h-full p-20 lg:ml-auto lg:block lg:w-1/2"
        />
        <div className="max-w-md text-balance">
          <Text
            tag="h2"
            variant="displayMD"
            className="font-display text-white"
          >
            Lorem ipsum dolor sit amet consectetur adipiscing
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Ut enim ad minim veniam quis nostrud exercitation ullamco laboris
            nisi ut aliquip ex ea commodo consequat duis aute irure dolor
          </Text>
          <div
            aria-labelledby="pricing-toggle"
            className="ring-base-800 bg-base-800 relative z-0 mx-auto mt-8 inline-flex w-fit justify-center gap-4 overflow-hidden rounded-full p-1.5 ring lg:mx-0"
          >
            <div
              id="toggle-slider"
              className="bg-base-900 absolute inset-0 w-1/2 rounded-full transition-transform duration-200 ease-in-out"
            ></div>
            <button
              id="monthly-btn"
              className="relative z-10 flex h-6 w-full items-center justify-center px-2 text-xs font-medium text-white transition-colors duration-300 focus:outline-none"
              type="button"
              aria-pressed="true"
            >
              Lorem
            </button>
            <button
              id="annual-btn"
              className="text-base-200 relative z-10 flex h-6 w-full items-center justify-center px-2 text-xs font-medium transition-colors duration-300 hover:text-white focus:text-white focus:outline-none"
              type="button"
              aria-pressed="false"
            >
              Dolor
            </button>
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
                <span
                  className="pricing-amount"
                  data-monthly={tier.monthly}
                  data-annual={tier.annual}
                >
                  {tier.monthly}
                </span>
                <span
                  className={`ml-1 text-sm font-normal tracking-normal ${tier.secondaryTextColor}`}
                >
                  <span className="monthly-text">/month</span>
                  <span className="annual-text" style={{ display: "none" }}>
                    /annually
                  </span>
                </span>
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
                variant={tier.button.variant as "default" | "accent" | "muted"}
                size="sm"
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
                  Lorem ipsum dolor sit
                </Text>
                <ul
                  className={`mt-4 flex flex-col gap-y-3 text-sm ${tier.primaryTextColor}`}
                  role="list"
                >
                  {tier.features.map((feature, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <Check
                        className={`size-5 shrink-0 ${tier.secondaryTextColor}`}
                      />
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
