import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** Shown instead of the granted scopes while they are unknown, so every surface says the same thing. */
export function sessionPermissionsUnavailableMessage(
  input: {
    readonly connected: boolean;
    /** The check errored; the client retries it while connected. */
    readonly failed: boolean;
    /** The environment answered that this session is not signed in; retrying will not change that. */
    readonly rejected: boolean;
  },
  resolve: M = mFallback,
): string {
  if (!input.connected)
    return resolve(msg("Connect to this environment to view this session’s permissions."));
  if (input.rejected)
    return resolve(msg("This environment did not accept your session. Reconnect to try again."));
  return input.failed
    ? resolve(msg("Could not verify your permissions. Retrying automatically."))
    : resolve(msg("Checking permissions…"));
}
