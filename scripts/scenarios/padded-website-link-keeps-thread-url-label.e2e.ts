/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./nowo.ts";

test(
  "Pasting a padded website link keeps its thread URL label",
  WEB,
  async ({ nowo, app, browser, screen }) => {
    const project = await nowo.project("demo");
    const linked = await nowo.thread({
      project,
      title: "Release checklist",
      messages: ["Draft the checklist"],
    });
    const target = await nowo.thread({ project, title: "Release notes", messages: ["Start"] });
    await nowo.open(target);
    const composer = screen.getByRole("textbox");
    await composer.tap();

    await browser.evaluate((threadId) => {
      const environment = window.location.pathname.split("/")[1];
      const href = `https://app.nowocodexd.invalid/threads/${environment}/${encodeURIComponent(threadId)}`;
      const clipboardData = new DataTransfer();
      clipboardData.setData(
        "text/plain",
        `See [${href}]( https://example.com "Example") and ${href}`,
      );
      const editor = document.activeElement;
      if (!editor?.matches('[contenteditable="true"]')) throw new Error("Composer is not focused");
      return editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    }, linked.threadId);

    const chip = composer.getByText("Release checklist", { exact: true });
    await chip.first().waitFor();
    await app.screenshot("pasted-website-link");
    await expect(chip).toHaveCount(1);
    await expect(composer.getByText(/\[https:\/\/app\.nowocodexd\.codes\/threads\//)).toBeVisible();
  },
);
