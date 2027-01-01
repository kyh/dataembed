import { PaintShader } from "#/components/site/paint-shader.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text } from "#/components/site/text.tsx";
import { siteConfig } from "#/lib/site-config.ts";

import dashboard from "../_assets/dashboard.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
import { MacDownloadButton } from "./mac-download-button.tsx";
import { MacDownloadNote } from "./mac-download-note.tsx";
import { ScrollWindow } from "./scroll-window.tsx";
import { Wrapper } from "./wrapper.tsx";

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
        <ScrollWindow className="bg-muted relative col-span-12 h-96 overflow-hidden rounded-xl lg:col-span-7 lg:h-full">
          <PaintShader seed={1} className="absolute inset-0 size-full" />
          <div className="relative size-full overflow-hidden pt-12 pl-8 lg:pt-16 lg:pl-12">
            <AppShot
              src={dashboard}
              alt="A dashboard of US power plants on their way: a technology filter, capacity waiting, being built and online this year, a map of the plants, and charts of capacity by stage, year and technology"
              sizes="(min-width: 64rem) 75vw, 150vw"
              preload
              className="h-auto w-[150%] max-w-none rounded-r-none rounded-b-none lg:w-[145%]"
            />
          </div>
        </ScrollWindow>
      </Grid>
    </Wrapper>
  </section>
);
