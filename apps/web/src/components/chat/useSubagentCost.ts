import type { ScopedThreadRef } from "@better-code/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadShells, threadFamilies } from "../../state/threads";

const NO_COST = Atom.make([] as const).pipe(Atom.withLabel("subagent-cost:none"));

/**
 * What the chat's subagents cost, read from their shell rows. Shell snapshots leave idle
 * subagents out, so a chat with any holds its thread family in the rows while it is open.
 */
export function useSubagentCost(threadRef: ScopedThreadRef | null, hasSubagents: boolean) {
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  // oxlint-disable-next-line bettercode/no-unreasoned-state-sync -- holds the chat's thread family in the shell rows while its subagents are counted
  useEffect(() => {
    if (!hasSubagents || environmentId === null || threadId === null) return;
    return threadFamilies.mount(appAtomRegistry, environmentId, threadId);
  }, [hasSubagents, environmentId, threadId]);
  return useAtomValue(
    threadRef === null ? NO_COST : environmentThreadShells.subagentCostAtom(threadRef),
  );
}
