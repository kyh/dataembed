import { DefaultSandbox, defineSandbox } from "eve/sandbox";

// A Vercel Sandbox once deployed; locally Docker, or just-bash under `next dev`. Its network is
// open: an import or a fetch reaches whatever site a person names.
export const environment = DefaultSandbox.environment({ justBash: { autoInstall: false } });

export default defineSandbox(() => environment.open({ networkPolicy: "allow-all" }));
