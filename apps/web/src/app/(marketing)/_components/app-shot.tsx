import { cn } from "cn";
import type { StaticImageData } from "next/image";
import Image from "next/image";

interface Shot {
  src: StaticImageData;
  alt: string;
}

/**
 * A screenshot of the app, captured from the demos. The alt says what it shows, since the
 * section text around it doesn't always. `phone` is a narrower one that small screens show instead.
 */
export const AppShot = ({
  src,
  alt,
  className,
  sizes,
  phone,
  preload = false,
}: Shot & {
  className?: string;
  sizes: string;
  phone?: Shot;
  preload?: boolean;
}) => {
  const look = cn("outline-border bg-background rounded-lg outline", className);

  return (
    <>
      <Image
        src={src}
        alt={alt}
        sizes={sizes}
        preload={preload}
        placeholder="blur"
        className={cn(look, phone && "max-sm:hidden")}
      />
      {phone && (
        <Image
          src={phone.src}
          alt={phone.alt}
          sizes="100vw"
          placeholder="blur"
          className={cn(look, "sm:hidden")}
        />
      )}
    </>
  );
};
