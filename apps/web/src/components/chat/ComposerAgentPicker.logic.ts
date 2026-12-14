import { selectableProviderOptionChoices } from "@better-code/client-runtime/model-traits";
import type { ProviderOptionDescriptor } from "@better-code/contracts";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

/** The option that picks who works the turn: OpenCode's agent, or an ACP agent's session mode. */
export function agentDescriptorOf(
  selects: ReadonlyArray<SelectDescriptor>,
): SelectDescriptor | null {
  return (
    selects.find(
      (descriptor) =>
        (descriptor.id === "agent" || descriptor.role === "mode") &&
        selectableProviderOptionChoices(descriptor).length > 1,
    ) ?? null
  );
}
