import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const integrations = [
  { name: "Figma", logo: "/images/integrations/1.svg" },
  { name: "Slack", logo: "/images/integrations/2.svg" },
  { name: "Notion", logo: "/images/integrations/3.svg" },
  { name: "GitHub", logo: "/images/integrations/4.svg" },
  { name: "Jira", logo: "/images/integrations/5.svg" },
  { name: "Trello", logo: "/images/integrations/6.svg" },
  { name: "Asana", logo: "/images/integrations/7.svg" },
  { name: "Zoom", logo: "/images/integrations/8.svg" },
];

export const Integrations = () => {
  return (
    <Wrapper variant="paddinglessDesktop" className="border-base-800 relative border-t">
      {/* Top Right Plus */}
      <Cross className="-top-[0.7rem] -right-[0.65rem]" />
      {/* Top left Plus */}
      <Cross className="-top-[0.7rem] -left-[0.65rem]" />
      <StripesBG
        aria-hidden="true"
        variant="base"
        direction="horizontal"
        className="lg:border-base-800 absolute inset-0 -mx-px mt-auto lg:ml-auto lg:w-1/2 lg:border-l"
      />

      <div className="relative grid grid-cols-1 items-center lg:grid-cols-2">
        <div className="p-8 text-balance">
          <Text tag="h2" variant="displayMD" className="font-display max-w-md text-white">
            Lorem ipsum dolor sit amet consectetur adipiscing elit
          </Text>

          <Button
            size="xs"
            variant="accent"
            className="mt-8 w-fit"
            render={<Link href="/integrations/home" />}
            nativeButton={false}
          >
            Lorem ipsum dolor sit
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-4 p-8">
          {integrations.slice(0, 6).map((integration) => (
            <div
              key={integration.name}
              className="bg-base-900 group bg-stripes relative flex aspect-square flex-col items-center justify-center p-8"
            >
              <Image
                src={integration.logo}
                alt={integration.name}
                width={300}
                height={300}
                className="size-8 grayscale duration-300 group-hover:grayscale-0 lg:size-12"
              />
            </div>
          ))}
        </div>
      </div>
    </Wrapper>
  );
};
