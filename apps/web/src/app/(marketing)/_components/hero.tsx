import { PaintShader } from "#/components/site/paint-shader.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text } from "#/components/site/text.tsx";
import { siteConfig } from "#/lib/site-config.ts";

import powerMapPhone from "../_assets/power-map-phone.webp";
import powerMap from "../_assets/power-map.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { MacDownloadButton } from "./mac-download-button.tsx";
import { MacDownloadNote } from "./mac-download-note.tsx";
import { ScrollWindow } from "./scroll-window.tsx";
import { Wrapper } from "./wrapper.tsx";

const ALT =
  "314 US power plants on a map, a dot for each, sized by capacity and colored by technology, over a chat bar that says Ask anything";

export const Hero = () => (
  <section>
    <Wrapper className="pt-15 pb-3 lg:h-svh">
      <Grid className="h-full gap-y-12 pt-3">
        <div className="col-span-12 flex flex-col justify-between lg:col-span-5 lg:py-12">
          <div>
            <Text tag="h1" variant="displayLG" className="text-balance">
              Tailored Software
            </Text>
            <Text variant="textLG" tone="muted" className="mt-4 max-w-md text-pretty">
              Connect your data and generate an app that fits the way you work.
            </Text>
          </div>
          <div className="mt-8 flex flex-col items-start gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <MacDownloadButton />
              <a href={siteConfig.repository} className={siteButtonVariants({ variant: "muted" })}>
                View on GitHub
              </a>
            </div>
            <MacDownloadNote />
          </div>
        </div>
        <ScrollWindow className="bg-muted relative col-span-12 aspect-5/6 overflow-hidden rounded-xl sm:aspect-square lg:aspect-auto lg:col-span-7 lg:h-full">
          <PaintShader seed={1} className="absolute inset-0 size-full" />
          <div className="relative flex size-full items-center justify-center p-6 lg:p-8">
            <AppShot
              src={powerMap}
              alt={ALT}
              phone={{ alt: ALT, src: powerMapPhone }}
              sizes="(min-width: 64rem) 50vw, 100vw"
              preload
              className="size-auto max-h-full max-w-full"
            />
          </div>
        </ScrollWindow>
      </Grid>
    </Wrapper>
  </section>
);
