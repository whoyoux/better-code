import { expect } from "e2e";

import { test, WEB } from "./nowo.ts";

test(
  "Closing Usage by shortcut restores focus after dismissing a branch picker",
  WEB,
  async ({ nowo, app, browser, screen }) => {
    await nowo.project("demo");
    await nowo.open("/");
    const trigger = browser
      .locator('[data-slot="combobox-trigger"][aria-label^="Branch:"]:visible')
      .first();
    await trigger.click();
    const search = browser.locator('input[placeholder="Search refs..."]');
    await search.click();

    await browser.keyboard.press("ControlOrMeta+u");
    const usage = screen.getByRole("dialog", "Usage");
    await usage.waitFor();
    await search.waitFor({ state: "hidden" });
    await browser.keyboard.press("ControlOrMeta+u");
    await usage.waitFor({ state: "hidden" });
    await trigger.waitFor();

    await app.screenshot("after-usage-closes");
    await expect(browser.locator('[data-workspace-area="composer"] :focus')).toHaveCount(1);
  },
);
