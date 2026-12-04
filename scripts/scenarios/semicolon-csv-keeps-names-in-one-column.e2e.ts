import { expect } from "e2e";

import { test, WEB } from "./nowo.ts";

test("Semicolon CSV keeps commas in names", WEB, async ({ nowo, app, browser, screen }) => {
  const project = await nowo.project("demo", {
    "people.csv": "Last, first;Role\nDoe, Jane;Engineer\nRoe, Rick;Designer\nPrince;Artist\n",
  });
  const thread = await nowo.thread({ project, title: "Check people", messages: ["Start"] });
  await nowo.open(thread);
  await screen.getByText("fixture turn complete", { exact: false }).waitFor();
  await browser.keyboard.press("Control+p");
  await screen.getByPlaceholder("Search files…").fill("people.csv");
  await screen.getByRole("option", "people.csv", { exact: false }).tap();

  const name = screen.getByText(/^Doe(?:, Jane)?$/);
  await name.waitFor();
  await app.screenshot("people-table");
  await expect(name).toHaveText("Doe, Jane");
});
