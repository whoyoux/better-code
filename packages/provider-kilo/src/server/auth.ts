import { ProviderSetupError, type ProviderAuthInteraction } from "@better-code/contracts";
import type { AcpRegistryAgentAccountAuth } from "@better-code/provider-acp-registry/server";
import { resolveSpawnCommand } from "@better-code/shared/shell";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeUtil from "node:util";

const LOGIN_ARGS = [
  "auth",
  "login",
  "--provider",
  "kilo",
  "--method",
  "Kilo Gateway (Device Authorization)",
  "--pure",
] as const;
const LOGOUT_ARGS = ["auth", "logout", "kilo", "--pure"] as const;

function kiloDeviceCode(line: string): ProviderAuthInteraction | undefined {
  const match = /\bOpen (https:\/\/\S{1,8192}) and enter code: ([\w-]{1,256})$/.exec(line);
  if (!match) return undefined;
  const url = URL.parse(match[1]!);
  if (
    url?.origin !== "https://app.kilo.ai" ||
    url.pathname !== "/device-auth" ||
    url.username ||
    url.password
  ) {
    return undefined;
  }
  return { type: "deviceCode", id: "kilo-device-code", url: url.href, userCode: match[2]! };
}

const spawnKiloAuth = Effect.fn("KiloAccount.spawnAuth")(function* (
  input: Parameters<AcpRegistryAgentAccountAuth["authenticate"]>[0],
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = yield* resolveSpawnCommand(input.executable, args, { env: input.environment });
  return yield* spawner.spawn(
    ChildProcess.make(command.command, command.args, {
      cwd: input.cwd,
      env: input.environment,
      shell: command.shell,
      forceKillAfter: "1 second",
    }),
  );
});

export const kiloAccountAuth: AcpRegistryAgentAccountAuth = {
  method: { id: "kilo-login", name: "Kilo Gateway", description: null, type: "agent" },
  authenticate: Effect.fn("KiloAccount.authenticate")(
    function* (input, context) {
      const child = yield* spawnKiloAuth(input, LOGIN_ARGS);
      let published = false;
      let loginSucceeded = false;
      const [code] = yield* Effect.all(
        [
          child.exitCode,
          child.all.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((output) => {
              const line = NodeUtil.stripVTControlCharacters(output).trim();
              if (/\bLogin successful$/.test(line)) loginSucceeded = true;
              if (published) return Effect.void;
              const interaction = kiloDeviceCode(line);
              if (!interaction) return Effect.void;
              published = true;
              return context.setInteraction(interaction);
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      if (code !== 0 || !loginSucceeded) return yield* Effect.fail("login_failed");
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          () =>
            new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "start",
              detail: "Kilo did not complete sign-in. Try again.",
            }),
        ),
      ),
  ),
  logout: Effect.fn("KiloAccount.logout")(function* (input) {
    const exitCode = yield* spawnKiloAuth(input, LOGOUT_ARGS).pipe(
      Effect.flatMap((child) =>
        Effect.all([child.exitCode, Stream.runDrain(child.all)], { concurrency: "unbounded" }),
      ),
      Effect.map(([code]) => code),
      Effect.orElseSucceed(() => -1),
    );
    if (exitCode !== 0) {
      return yield* new ProviderSetupError({
        instanceId: input.instanceId,
        operation: "logout",
        detail: "Kilo could not sign out. Refresh provider status or try again.",
      });
    }
  }),
};
