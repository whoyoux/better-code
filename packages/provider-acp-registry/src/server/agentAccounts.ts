import type { ServerProviderUsageLimits } from "@better-code/contracts";
import type * as Effect from "effect/Effect";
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

/** Account probes by registry agent id. */
export type AcpRegistryAgentAccountProbes = ReadonlyMap<string, AcpRegistryAgentAccountProbe>;
