import { expect } from "e2e";

import { test, WEB } from "./nowo.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ nowo, app, screen }) => {
    const project = await nowo.project("demo");
    const thread = await nowo.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await nowo.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
