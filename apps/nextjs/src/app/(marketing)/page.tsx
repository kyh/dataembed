import { Feature1 } from "./_components/feature-1";
import { Feature2 } from "./_components/feature-2";
import { Hero } from "./_components/hero";
import { Integrations } from "./_components/integrations";
import { Marquee } from "./_components/marquee";
import { Pricing } from "./_components/pricing";

const Page = () => {
  return (
    <>
      <Hero />
      <Marquee />
      <Feature1 />
      <Feature2 />
      <Integrations />
      <Pricing />
    </>
  );
};

export default Page;
