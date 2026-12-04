import { expect } from "e2e";

import { test, WEB } from "./nowo.ts";

test(
  "A moved draft loads the workspace default of a project it has never opened",
  WEB,
  async ({ nowo, app, browser, screen }) => {
    await nowo.project("checkout-project", {
      "nowocodexd.json": JSON.stringify({ defaultThreadEnvMode: "local" }),
    });
    await nowo.open();
    const picker = browser.locator("[data-draft-project-trigger]");
    const workspace = browser.locator('[data-composer-shortcut="composer.workspace"]');
    await picker.filter({ hasText: "checkout-project" }).waitFor();
    await screen.getByRole("textbox").fill("Plan the implementation");

    await nowo.project("worktree-project", {
      "nowocodexd.json": JSON.stringify({ defaultThreadEnvMode: "worktree" }),
    });
    await picker.tap();
    await screen.getByRole("option", "worktree-project", { exact: true }).tap();
    await picker.filter({ hasText: "worktree-project" }).waitFor();
    await app.screenshot("workspace-after-moving-draft");
    await expect(workspace).toContainText("New worktree");
  },
);
