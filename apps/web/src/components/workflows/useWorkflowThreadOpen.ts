import {
  type LinkedThreadOpen,
  resolveLinkedThreadOpen,
} from "@better-code/client-runtime/linked-thread";
import type { EnvironmentId } from "@better-code/contracts";

import { useConnectedEnvironmentIds, useEnvironment } from "../../state/environments";

// Better Code has no linked environments; code that reads them sees none.
const NO_LINKED_ENVIRONMENTS: ReadonlyMap<EnvironmentId, string> = new Map();

/**
 * How this client opens an agent's thread on `environmentId` from a run on `viaEnvironmentId`:
 * its own connection, else through the run's server when that server links to it.
 */
export function useWorkflowThreadOpen(
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId,
): { readonly open: LinkedThreadOpen; readonly label: string | null } {
  const own = useEnvironment(environmentId);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const linkedLabel = NO_LINKED_ENVIRONMENTS.get(environmentId);
  const open = resolveLinkedThreadOpen({
    environmentId,
    viaEnvironmentId,
    own: own === null ? undefined : { connected },
    linked: linkedLabel !== undefined,
  });
  return { open, label: open === "linked" ? (linkedLabel ?? null) : (own?.label ?? null) };
}
