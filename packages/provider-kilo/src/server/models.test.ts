import type { ServerProviderModel } from "@better-code/contracts";
import { expect, it } from "vite-plus/test";
import { kiloModelDecorator } from "./models.ts";

const model: ServerProviderModel = {
  slug: "kilo/aion-labs/aion-3.5",
  name: "Kilo Gateway/AionLabs: Aion 3.5",
  isCustom: false,
  capabilities: null,
};

it("joins gateway details by model ID and keeps the ACP ID and variant label", () => {
  const decorate = kiloModelDecorator([
    null,
    {
      id: "aion-labs/aion-3.5",
      context_length: 262144,
      top_provider: { max_completion_tokens: 32768 },
      pricing: { prompt: "0", completion: "0.000006" },
    },
  ]);
  const variant = {
    ...model,
    slug: `${model.slug}/high`,
    name: `${model.name} High`,
  };
  expect(decorate(variant)).toEqual({
    ...variant,
    name: "AionLabs: Aion 3.5 High",
    details: {
      contextTokens: 262144,
      maxOutputTokens: 32768,
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 6,
    },
  });
});

it("shortens the label when data is missing and leaves other Kilo backends alone", () => {
  const decorate = kiloModelDecorator([]);
  expect(decorate(model)).toEqual({ ...model, name: "AionLabs: Aion 3.5" });
  const externalModel = { ...model, slug: "openrouter/aion-labs/aion-3.5" };
  expect(decorate(externalModel)).toBe(externalModel);
});
