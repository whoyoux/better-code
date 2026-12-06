import type {
  ProviderAuthMethod,
  ProviderInstanceId,
  ProviderSetupError,
  ServerProviderUsageLimits,
} from "@better-code/contracts";
import type { ProviderAuthFlowContext } from "@better-code/provider-core/server/providerAuthFlow";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** The registry agent's own executable, as the registry launches it for this instance. */
export interface AcpRegistryAgentAccountProbeInput {
  readonly executable: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
}

export interface AcpRegistryAgentAccount {
  readonly usageLimits: ServerProviderUsageLimits;
  readonly auth?: {
    readonly status: "authenticated" | "unauthenticated";
    readonly email?: string;
    readonly label?: string;
    readonly workspaceId?: string;
  };
}

/**
 * Reads the signed-in account of one registry agent, such as its credit balance. The shared ACP
 * integration stays agent-neutral: a package that owns the agent supplies the probe, and the probe
 * asks the agent's own CLI rather than reading its credentials or calling its vendor's API.
 */
export type AcpRegistryAgentAccountProbe = (
  input: AcpRegistryAgentAccountProbeInput,
) => Effect.Effect<AcpRegistryAgentAccount, never, ChildProcessSpawner.ChildProcessSpawner>;

type AccountAuthInput = AcpRegistryAgentAccountProbeInput & {
  readonly instanceId: ProviderInstanceId;
};

/** Account management via the agent's CLI, separate from ACP session authentication. */
export interface AcpRegistryAgentAccountAuth {
  readonly method: ProviderAuthMethod;
  readonly authenticate: (
    input: AccountAuthInput,
    context: ProviderAuthFlowContext,
  ) => Effect.Effect<
    void,
    ProviderSetupError,
    ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >;
  readonly logout: (
    input: AccountAuthInput,
  ) => Effect.Effect<
    void,
    ProviderSetupError,
    ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >;
}

export interface AcpRegistryAgentAccountIntegration {
  readonly probe: AcpRegistryAgentAccountProbe;
  readonly auth?: AcpRegistryAgentAccountAuth;
}
