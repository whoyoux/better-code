import { describe, expect, it } from "vite-plus/test";

import {
  NOWO_MCP_TOOL_NAMES,
  resolveNowoMcpSummaryAction,
  resolveNowoMcpToolDefinition,
  resolveNowoMcpToolPresentation,
} from "./nowoMcpToolPresentation.ts";

describe("resolveNowoMcpToolPresentation", () => {
  it("recognizes every Nowo tool across provider prefixes and completion suffixes", () => {
    for (const tool of NOWO_MCP_TOOL_NAMES) {
      const presentation = resolveNowoMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__nowo-code__",
        "mcp__nowo_code__",
        "mcp__nowocodexd__",
        "Nowo-code.",
        "nowocodexd.",
        "nowo-code-direct.",
        "mcp__nowo_code_direct__",
        "nowo_code/",
        "nowocodexd:",
        "mcp_nowo-code_",
        "Nowo Code ",
        "nowo-code · ",
      ]) {
        expect(resolveNowoMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveNowoMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });

  it("matches OpenCode 2's per-thread server names, whose thread ids hold underscores", () => {
    expect(
      resolveNowoMcpToolPresentation("nowo-code-thread_opencode2-adapter_delegate_task")
        ?.displayName,
    ).toBe("Delegate a child task");
    expect(
      resolveNowoMcpToolPresentation("nowo-code-thread_opencode2-adapter_not_a_tool"),
    ).toBeNull();
  });
});

describe("resolveNowoMcpToolDefinition", () => {
  it("labels an action tool call as the action it ran", () => {
    expect(
      resolveNowoMcpToolDefinition("mcp__nowo-code__preview_act", { action: "type" })?.labels,
    ).toEqual(resolveNowoMcpToolDefinition("preview_type")?.labels);
    expect(
      resolveNowoMcpToolDefinition("nowo_thread_transfer", { action: "fork" })?.displayName,
    ).toBe(resolveNowoMcpToolDefinition("nowo_thread_fork")?.displayName);
    expect(resolveNowoMcpToolDefinition("preview_act", { action: "unknown" })?.labels[2]).toBe(
      "Used",
    );
  });
});

describe("resolveNowoMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveNowoMcpSummaryAction("mcp__nowo-code__nowo_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveNowoMcpSummaryAction("nowo_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveNowoMcpSummaryAction("nowo_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveNowoMcpSummaryAction("nowo_thread_configure", {})).toBe("thread-configuration");
    expect(resolveNowoMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveNowoMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
