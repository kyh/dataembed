import { DefaultSandbox, defineSandbox } from "eve/sandbox";

export const environment = DefaultSandbox.environment({ justBash: { autoInstall: false } });

export default defineSandbox(async () => await environment.open({ networkPolicy: "allow-all" }));
