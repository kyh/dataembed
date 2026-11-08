/** The copilot in its dock while the deployment has no agent, then turned off. */
import type { Check } from "./harness";
import { gone, open, ownWorkspace, shown, toast, visit } from "./harness";

export const copilotTurnedOff: Check = {
  id: 11,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Copilot");
    const { page } = await open(run, run.owner, `/${slug}/settings/plugins`);
    const dock = page.locator("[data-side-panel]");
    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });

    await toggle.click();
    await shown(dock);
    await shown(
      dock.getByRole("status").filter({ hasText: "AI isn't available on this deployment yet" }),
    );
    await page.getByRole("switch", { exact: true, name: "Turn off Copilot" }).click();
    await shown(toast(page, "Copilot turned off"));
    await gone(dock);
    await gone(toggle);

    await visit(run, page, `/${slug}/objects/companies`);
    await gone(dock);
    await gone(toggle);
    await page.keyboard.press("Meta+J");
    await gone(dock);
  },
  title: "The copilot turned off",
};
