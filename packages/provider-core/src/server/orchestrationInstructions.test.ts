import { assert, describe, it } from "@effect/vitest";

import {
  NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS,
  NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  NOWO_CODE_ORCHESTRATION_INSTRUCTIONS,
  nowoAcpPromptWithInstructions,
  nowoOrchestrationPrompt,
  nowoOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("Nowo device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of [
      "`device_list`",
      "`device_open`",
      "`agent-device`",
      "ssh",
      "`hostId`",
      "`deviceId`",
    ]) {
      assert.include(NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    // device_open rejects `id`, which is only device_list's field for the device.
    assert.notInclude(NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS, "`id`");
    assert.notInclude(NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__nowo-code__device_list,mcp__nowo-code__device_open,mcp__nowo-code__device_screenshot,mcp__nowo-code__device_close`.";
    assert.include(NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session unless the user explicitly asked; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(nowoOrchestrationSystemPrompt(true, true), NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(nowoOrchestrationSystemPrompt(true, false), "## Nowo Code devices");
    assert.isUndefined(nowoOrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      nowoOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasNowoMcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## Nowo Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      nowoOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasNowoMcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), NOWO_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      nowoOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasNowoMcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), NOWO_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasNowoMcp: true, hasDeviceTools: false } as const;
    const withDevices = nowoAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, NOWO_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      nowoAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      nowoAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## Nowo Code devices",
    );
    const withProxy = nowoAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(nowoAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
