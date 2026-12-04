import { assert, describe, it } from "@effect/vitest";

import {
  BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS,
  BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  BETTER_CODE_ORCHESTRATION_INSTRUCTIONS,
  betterAcpPromptWithInstructions,
  betterOrchestrationPrompt,
  betterOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("Better device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of [
      "`device_list`",
      "`device_open`",
      "`agent-device`",
      "ssh",
      "`hostId`",
      "`deviceId`",
    ]) {
      assert.include(BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    // device_open rejects `id`, which is only device_list's field for the device.
    assert.notInclude(BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS, "`id`");
    assert.notInclude(BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__better-code__device_list,mcp__better-code__device_open,mcp__better-code__device_screenshot,mcp__better-code__device_close`.";
    assert.include(BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session unless the user explicitly asked; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(
      betterOrchestrationSystemPrompt(true, true),
      BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.notInclude(betterOrchestrationSystemPrompt(true, false), "## Better Code devices");
    assert.isUndefined(betterOrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      betterOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasBetterMcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## Better Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      betterOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasBetterMcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), BETTER_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      betterOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasBetterMcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), BETTER_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasBetterMcp: true,
      hasDeviceTools: false,
    } as const;
    const withDevices = betterAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, BETTER_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      betterAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      betterAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## Better Code devices",
    );
    const withProxy = betterAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(betterAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
