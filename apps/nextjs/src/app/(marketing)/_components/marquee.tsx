import React from "react";
import Image from "next/image";

import { StripesBG } from "./stripes-bg";

const logos = [
  { src: "/images/brands/1.svg", alt: "b1 Logo" },
  { src: "/images/brands/2.svg", alt: "b2 Logo" },
  { src: "/images/brands/3.svg", alt: "b3 Logo" },
  { src: "/images/brands/4.svg", alt: "b4 Logo" },
  { src: "/images/brands/5.svg", alt: "b5 Logo" },
  { src: "/images/brands/6.svg", alt: "b6 Logo" },
  { src: "/images/brands/7.svg", alt: "b7 Logo" },
  { src: "/images/brands/8.svg", alt: "b8 Logo" },
  { src: "/images/brands/9.svg", alt: "b9 Logo" },
  { src: "/images/brands/10.svg", alt: "b10 Logo" },
  { src: "/images/brands/11.svg", alt: "b11 Logo" },
  { src: "/images/brands/12.svg", alt: "b12 Logo" },
];

export const Marquee = () => {
  return (
    <section>
      <div className="relative overflow-hidden">
        <StripesBG
          variant="base"
          className="absolute inset-0 -mx-px mt-auto p-20"
        />
        <div className="animate-marquee space-nowrap pause-on-hover relative flex items-center gap-12 py-8 lg:gap-24">
          {logos.map((logo, index) => (
            <Image
              key={index}
              width={200}
              height={100}
              className="h-4 invert"
              src={logo.src}
              alt={logo.alt}
            />
          ))}
        </div>
      </div>
    </section>
  );
};
