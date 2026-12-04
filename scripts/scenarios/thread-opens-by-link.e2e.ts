import { expect } from "e2e";

import { test, WEB } from "./better.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ better, app, screen }) => {
    const project = await better.project("demo");
    const thread = await better.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await better.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
