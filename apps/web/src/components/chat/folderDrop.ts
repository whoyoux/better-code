import type { PreparedConnection } from "@better-code/client-runtime/connection";
import { PRIMARY_LOCAL_ENVIRONMENT_ID, type EnvironmentId } from "@better-code/contracts";

import { desktopLocalBackendId } from "~/connection/desktopLocal";

export type FolderDropTarget = "local" | { readonly wslBackendId: string };

export function folderDropTarget(input: {
  environmentId: EnvironmentId;
  primaryEnvironmentId: EnvironmentId | null;
  connection: Pick<PreparedConnection, "target"> | null;
  primaryRunsInWsl: boolean;
}): FolderDropTarget {
  if (input.primaryEnvironmentId !== null && input.environmentId === input.primaryEnvironmentId) {
    return input.primaryRunsInWsl ? { wslBackendId: PRIMARY_LOCAL_ENVIRONMENT_ID } : "local";
  }
  const backendId = input.connection ? desktopLocalBackendId(input.connection.target) : null;
  return backendId?.startsWith("wsl:") ? { wslBackendId: backendId } : "local";
}

export function resolveDroppedFolderPath(
  folder: File,
  getPathForFile: ((file: File) => string) | undefined,
): string | null {
  const path = getPathForFile?.(folder);
  return typeof path === "string" && path.length > 0 ? path : null;
}
