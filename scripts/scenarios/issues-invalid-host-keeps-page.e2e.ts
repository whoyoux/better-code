import { expect } from "e2e";

import { test, WEB } from "./better.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ better, app, browser }) => {
  await better.project("demo");
  await better.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});
