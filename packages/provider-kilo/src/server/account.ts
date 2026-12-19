import type {
  AcpRegistryAgentAccount,
  AcpRegistryAgentAccountProbe,
} from "@better-code/provider-acp-registry/server";
import {
  AUTH_PROBE_TIMEOUT_MS,
  providerProbeEnvironment,
  resolveProviderProbeTimeoutMs,
  spawnAndCollect,
} from "@better-code/provider-core/server/snapshotProbe";
import { resolveSpawnCommand } from "@better-code/shared/shell";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";

/** Kilo's id in the official ACP Registry. */
export const KILO_REGISTRY_AGENT_ID = "kilo";

/**
 * `kilo profile --json` asks Kilo for the signed-in account through Kilo's own CLI, so Better never
 * reads Kilo's credentials or calls its API. `--pure` keeps the user's plugins from loading.
 */
const PROFILE_ARGS = ["profile", "--json", "--pure"] as const;

const KiloProfile = Schema.fromJsonString(
  Schema.Struct({
    email: Schema.String,
    team: Schema.String,
    organizationId: Schema.NullOr(Schema.String),
    balance: Schema.Finite,
  }),
);
const decodeKiloProfile = Schema.decodeUnknownOption(KiloProfile);

const unavailable = (
  checkedAt: string,
  reason: "unsupported" | "probeFailed",
  message: string,
): AcpRegistryAgentAccount => ({
  usageLimits: { checkedAt, windows: [], unavailable: { reason, message } },
  ...(reason === "unsupported" ? { auth: { status: "unauthenticated" } } : {}),
});

/**
 * The account and credit balance from `kilo profile --json`. For a team login Kilo reports the
 * team's balance, which every member spends. Kilo runs without a Kilo login too (its free models or
 * another provider's key), so a missing login only means there is no balance to show.
 */
export function kiloAccountFromProfile(
  output: { readonly code: number; readonly stdout: string; readonly stderr: string } | undefined,
  checkedAt: string,
): AcpRegistryAgentAccount {
  if (output === undefined) {
    return unavailable(checkedAt, "probeFailed", "Kilo did not report the account in time.");
  }
  if (output.code !== 0) {
    if (output.stderr.includes("Not authenticated with Kilo Gateway")) {
      return unavailable(checkedAt, "unsupported", "Sign in to Kilo to see your credit balance.");
    }
    if (output.stderr.includes("expired or was revoked")) {
      return unavailable(
        checkedAt,
        "unsupported",
        "Your Kilo sign-in expired. Sign in to Kilo again to see your credit balance.",
      );
    }
    return unavailable(checkedAt, "probeFailed", "Kilo could not read the account.");
  }
  const profile = Option.getOrUndefined(decodeKiloProfile(output.stdout.trim()));
  if (profile === undefined) {
    return unavailable(checkedAt, "probeFailed", "Kilo reported an account Better could not read.");
  }
  const team = profile.team.trim();
  const email = profile.email.trim();
  const organizationId = profile.organizationId?.trim();
  return {
    usageLimits: {
      checkedAt,
      windows: [],
      ...(organizationId || profile.balance > 0
        ? {
            balance: { amount: profile.balance, currency: "USD", ...(team ? { label: team } : {}) },
          }
        : {}),
    },
    auth: {
      status: "authenticated",
      ...(email ? { email } : {}),
      ...(team ? { label: team } : {}),
      ...(organizationId ? { workspaceId: organizationId } : {}),
    },
  };
}

export const probeKiloAccount: AcpRegistryAgentAccountProbe = Effect.fn("probeKiloAccount")(
  function* (input) {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const environment = providerProbeEnvironment(input.environment);
    const output = yield* Effect.gen(function* () {
      const spawnCommand = yield* resolveSpawnCommand(input.executable, PROFILE_ARGS, {
        env: environment,
      });
      return yield* spawnAndCollect(
        input.executable,
        ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          cwd: input.cwd,
          env: environment,
          shell: spawnCommand.shell,
        }),
      );
    }).pipe(
      Effect.timeoutOption(
        resolveProviderProbeTimeoutMs("kilo", AUTH_PROBE_TIMEOUT_MS, input.environment),
      ),
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    return kiloAccountFromProfile(output, checkedAt);
  },
);
