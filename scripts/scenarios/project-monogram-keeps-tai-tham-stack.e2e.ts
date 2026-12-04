import { expect } from "e2e";

import { test, WEB } from "./better.ts";

test(
  "An automatic project monogram keeps a Tai Tham stacked initial intact",
  WEB,
  async ({ better, app, browser }) => {
    await better.project("ᨠ᩠ᨠ Alpha");
    await better.open();

    // The monogram tile is aria-hidden, so it has no accessible role or name.
    const monogram = browser.locator("[data-slot=project-monogram] text").first();
    await monogram.waitFor({ timeout: 120_000 });
    await app.screenshot("project-monogram");
    expect(await monogram.textContent()).toBe("ᨠ᩠ᨠA");
  },
);
