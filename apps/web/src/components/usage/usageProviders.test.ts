import { describe, expect, it } from "vite-plus/test";

import { rankProvidersByMetric, usageModelLabel } from "./usageProviders";

describe("usageModelLabel", () => {
  it.each([
    ["Kilo Gateway/kilo/~deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"],
    ["kilo/anthropic/claude-sonnet-4-6", "anthropic/claude-sonnet-4-6"],
    ["deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-pro"],
  ])("formats the Kilo model %s", (model, label) => {
    expect(usageModelLabel("kilo", model)).toBe(label);
    expect(usageModelLabel("opencode", model)).toBe(model);
  });
});

describe("rankProvidersByMetric", () => {
  it("ranks by the selected metric, highest first", () => {
    const totals = [
      { provider: "codex" as const, totalTokens: 100, costUsd: 20 },
      { provider: "claude" as const, totalTokens: 200, costUsd: 10 },
    ];
    const providers = ["codex", "claude"] as const;

    expect(rankProvidersByMetric(providers, totals, "tokens")).toEqual(["claude", "codex"]);
    expect(rankProvidersByMetric(providers, totals, "cost")).toEqual(["codex", "claude"]);
  });

  it("keeps ties in input order without reordering the shared provider list", () => {
    const totals = [
      { provider: "codex" as const, totalTokens: 10, costUsd: 1 },
      { provider: "claude" as const, totalTokens: 10, costUsd: 1 },
      { provider: "grok" as const, totalTokens: 20, costUsd: 2 },
    ];
    const providers = ["claude", "codex", "grok"] as const;

    expect(rankProvidersByMetric(providers, totals, "tokens")).toEqual(["grok", "claude", "codex"]);
    expect(providers).toEqual(["claude", "codex", "grok"]);
  });
});
