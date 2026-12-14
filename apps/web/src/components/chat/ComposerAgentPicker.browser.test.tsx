import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@better-code/contracts";
import { createModelCapabilities } from "@better-code/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerAgentPicker } from "./ComposerAgentPicker";
import { ComposerEffortColumn } from "./ComposerModelEffort";

// Shaped like Kilo over ACP: its agents are the session mode.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "kilo/anthropic/claude-opus-5.5",
    name: "Claude Opus 5.5",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session mode",
          type: "select",
          role: "mode",
          currentValue: "code",
          options: [
            { id: "code", label: "Code" },
            { id: "ask", label: "Ask" },
            { id: "tech-lead", label: "tech-lead" },
          ],
        },
        {
          id: "effort",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
          ],
        },
      ],
    }),
  },
];

function Composer() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("kilo"),
    models,
    model: "kilo/anthropic/claude-opus-5.5",
    modelOptions: options,
    onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) =>
      setOptions(next ?? []),
  };
  return (
    <>
      <ComposerAgentPicker traits={traits} size="sm" />
      <div data-model-picker-effort>
        <ComposerEffortColumn traits={traits} />
      </div>
    </>
  );
}

it("picks the agent beside the model and keeps it out of the model picker", async () => {
  await using screen = await render(<Composer />, { router: false }); // no routes involved

  const agent = screen.getByRole("button", { name: "Session mode: Code" });
  await expect.element(agent).toBeInTheDocument();
  // Only the agent picker offers the mode; the model picker's column no longer lists it.
  expect(agent.elements()).toHaveLength(1);
  await expect.element(screen.getByRole("radiogroup", { name: "Thinking" })).toBeInTheDocument();
  await expect
    .element(page.getByRole("menuitemradio", { name: "tech-lead" }))
    .not.toBeInTheDocument();

  await userEvent.click(agent);
  await userEvent.click(page.getByRole("menuitemradio", { name: "tech-lead" }));
  await expect
    .element(screen.getByRole("button", { name: "Session mode: tech-lead" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});
