import {
  type AuthEnvironmentScope,
  type AuthMcpClientAccess,
  AuthStandardClientScopes,
  mcpClientScopes,
} from "@better-code/contracts";

import type * as EnvironmentAuth from "./EnvironmentAuth.ts";

/** Issues a one-time pairing code, or an agent sign-in approval code when `access` is set. */
export const issuePairingCode = (
  auth: EnvironmentAuth.EnvironmentAuth["Service"],
  input: {
    readonly scopes?: ReadonlyArray<AuthEnvironmentScope>;
    readonly label?: string;
    readonly access?: AuthMcpClientAccess;
  } = {},
) =>
  auth.createPairingLink({
    scopes: input.access
      ? mcpClientScopes(input.access)
      : (input.scopes ?? AuthStandardClientScopes),
    ...(input.label ? { label: input.label } : {}),
    ...(input.access ? { mcpApproval: input.access } : {}),
  });
