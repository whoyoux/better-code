import type { EnvironmentId, ProviderInstanceId } from "@better-code/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** Rereads one agent's limits, such as its credit balance; null when the viewer may not refresh. */
export function useRefreshCredits(
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId | null,
) {
  const canRefresh = useAtomValue(serverEnvironment.refreshProviders.permissionAtom(environmentId));
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    label: "Refresh credits",
  });
  const [refreshing, setRefreshing] = useState(false);
  if (!canRefresh || instanceId === null) return null;
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    // The command settles to a result instead of throwing, so the button always comes back.
    await refreshProviders({ environmentId, input: { instanceId, limitsOnly: true } });
    setRefreshing(false);
  };
  return { refreshing, refresh };
}
