import { describe, expect, it } from "vite-plus/test";

import {
  BETTER_MCP_TOOL_NAMES,
  resolveBetterMcpSummaryAction,
  resolveBetterMcpToolDefinition,
  resolveBetterMcpToolPresentation,
} from "./betterMcpToolPresentation.ts";

describe("resolveBetterMcpToolPresentation", () => {
  it("recognizes every Better tool across provider prefixes and completion suffixes", () => {
    for (const tool of BETTER_MCP_TOOL_NAMES) {
      const presentation = resolveBetterMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__better-code__",
        "mcp__better_code__",
        "mcp__bettercode__",
        "Better-code.",
        "bettercode.",
        "better-code-direct.",
        "mcp__better_code_direct__",
        "better_code/",
        "bettercode:",
        "mcp_better-code_",
        "Better Code ",
        "better-code · ",
      ]) {
        expect(resolveBetterMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveBetterMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });

  it("matches OpenCode 2's per-thread server names, whose thread ids hold underscores", () => {
    expect(
      resolveBetterMcpToolPresentation("better-code-thread_opencode2-adapter_delegate_task")
        ?.displayName,
    ).toBe("Delegate a child task");
    expect(
      resolveBetterMcpToolPresentation("better-code-thread_opencode2-adapter_not_a_tool"),
    ).toBeNull();
  });
});

describe("resolveBetterMcpToolDefinition", () => {
  it("labels an action tool call as the action it ran", () => {
    expect(
      resolveBetterMcpToolDefinition("mcp__better-code__preview_act", { action: "type" })?.labels,
    ).toEqual(resolveBetterMcpToolDefinition("preview_type")?.labels);
    expect(
      resolveBetterMcpToolDefinition("better_thread_transfer", { action: "fork" })?.displayName,
    ).toBe(resolveBetterMcpToolDefinition("better_thread_fork")?.displayName);
    expect(resolveBetterMcpToolDefinition("preview_act", { action: "unknown" })?.labels[2]).toBe(
      "Used",
    );
  });
});

describe("resolveBetterMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(
      resolveBetterMcpSummaryAction("mcp__better-code__better_queue", { action: "list" }),
    ).toBe("queue-list");
    expect(resolveBetterMcpSummaryAction("better_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveBetterMcpSummaryAction("better_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveBetterMcpSummaryAction("better_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(resolveBetterMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveBetterMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
