import { cn } from "cn";
import type { StaticImageData } from "next/image";
import Image from "next/image";

/**
 * A screenshot of the app, captured from the Sales sample. The alt says what it shows, since the
 * section text around it doesn't always.
 */
export const AppShot = ({
  src,
  alt,
  className,
  sizes,
  preload = false,
}: {
  src: StaticImageData;
  alt: string;
  className?: string;
  sizes: string;
  preload?: boolean;
}) => (
  <Image
    src={src}
    alt={alt}
    sizes={sizes}
    preload={preload}
    placeholder="blur"
    className={cn("outline-border bg-background rounded-lg outline", className)}
  />
);
