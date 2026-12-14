import { describe, expect, it } from "vite-plus/test";

import { agentDescriptorOf } from "./ComposerAgentPicker.logic";

const select = (id: string, choices: ReadonlyArray<string>, role?: "mode" | "reasoning") => ({
  id,
  label: id,
  type: "select" as const,
  options: choices.map((choice) => ({ id: choice, label: choice })),
  ...(role ? { role } : {}),
});

describe("agentDescriptorOf", () => {
  it("finds an ACP session mode or an OpenCode agent", () => {
    const effort = select("effort", ["low", "high"], "reasoning");
    const mode = select("mode", ["code", "ask", "tech-lead"], "mode");
    expect(agentDescriptorOf([effort, mode])).toBe(mode);
    const agent = select("agent", ["build", "pm"]);
    expect(agentDescriptorOf([effort, agent])).toBe(agent);
  });

  it("skips a choice of one and options that pick nothing about the agent", () => {
    expect(agentDescriptorOf([select("mode", ["code"], "mode")])).toBeNull();
    expect(agentDescriptorOf([select("contextWindow", ["200k", "1m"])])).toBeNull();
  });
});
