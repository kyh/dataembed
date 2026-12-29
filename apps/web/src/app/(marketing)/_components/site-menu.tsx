"use client";

import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { MenuIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { SessionCta } from "./session-cta.tsx";
import { Wrapper } from "./wrapper.tsx";

interface SiteMenuProps {
  cta: Pick<React.ComponentProps<typeof SessionCta>, "signedIn" | "signedOut">;
  links: readonly { href: string; title: string }[];
}

/**
 * The header's links below `lg`: a button in the bar opens them in a card under it, closed by a
 * link, Escape or a press anywhere else. A popover, so the focus is the library's to move: into
 * the card as it opens, back to the button as it closes.
 */
export const SiteMenu = ({ cta, links }: SiteMenuProps) => {
  const [open, setOpen] = useState(false);
  const below = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={open ? "Close menu" : "Open menu"}
        render={<Button variant="ghost" size="icon" className="size-8 lg:hidden" />}
      >
        {open ? (
          <XIcon className="text-foreground size-5" />
        ) : (
          <MenuIcon className="text-foreground size-5" />
        )}
      </PopoverTrigger>
      <div className="absolute inset-x-0 top-full lg:hidden">
        <Wrapper>
          <div ref={below} />
        </Wrapper>
      </div>
      <PopoverContent
        aria-label="Menu"
        anchor={below}
        container={below}
        sideOffset={8}
        variant="panel"
        padding="xl"
        className="w-(--anchor-width) gap-10"
      >
        <nav aria-label="Main" className="flex flex-col items-start gap-2">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onNavigate={close}
              className="text-foreground hover:text-muted-foreground text-lg tracking-tight duration-200"
            >
              {link.title}
            </Link>
          ))}
        </nav>
        <SessionCta {...cta} onNavigate={close} />
      </PopoverContent>
    </Popover>
  );
};
