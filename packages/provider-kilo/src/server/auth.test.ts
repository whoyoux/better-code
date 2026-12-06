import { ProviderInstanceId, type ProviderAuthInteraction } from "@better-code/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { kiloAccountAuth } from "./auth.ts";

const input = {
  instanceId: ProviderInstanceId.make("kilo"),
  executable: "/managed/kilo",
  environment: { XDG_DATA_HOME: "/test/data" },
  cwd: "/test",
};

it.layer(NodeServices.layer)("Kilo account auth", (it) => {
  it.effect("publishes the browser authorization from the CLI before the command exits", () =>
    Effect.gen(function* () {
      const completion = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
      const interaction = yield* Deferred.make<ProviderAuthInteraction>();
      const spawner = ChildProcessSpawner.make((command) => {
        assert.isTrue(ChildProcess.isStandardCommand(command));
        if (ChildProcess.isStandardCommand(command)) {
          assert.equal(command.command, input.executable);
          assert.deepEqual(command.args, [
            "auth",
            "login",
            "--provider",
            "kilo",
            "--method",
            "Kilo Gateway (Device Authorization)",
            "--pure",
          ]);
          assert.deepEqual(command.options.env, input.environment);
        }
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Deferred.await(completion),
            exitStatus: Deferred.await(completion).pipe(
              Effect.map((code) => ({ _tag: "Exited", code })),
            ),
            isRunning: Effect.succeed(true),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.make(
              "• Open https://app.kilo.ai.example.com/device-auth and enter code: ignored\r\n",
              "• \u001b[36mOpen https://app.kilo.ai/device-auth?code=example",
              "\u001b[0m and enter code: example\r\n",
            ).pipe(
              Stream.concat(
                Stream.fromEffect(Deferred.await(completion)).pipe(
                  Stream.map((code) =>
                    code === 0 ? "◆ Login successful\r\n" : "Login failed\r\n",
                  ),
                ),
              ),
              Stream.encodeText,
            ),
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });

      const login = yield* kiloAccountAuth
        .authenticate(input, {
          flowId: "test",
          expiresAt: 0,
          verifying: Effect.void,
          setInteraction: (value) => Deferred.succeed(interaction, value).pipe(Effect.asVoid),
        })
        .pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.forkScoped,
        );

      assert.deepEqual(yield* Deferred.await(interaction), {
        type: "deviceCode",
        id: "kilo-device-code",
        url: "https://app.kilo.ai/device-auth?code=example",
        userCode: "example",
      });
      yield* Deferred.succeed(completion, ChildProcessSpawner.ExitCode(0));
      yield* Fiber.join(login);
    }),
  );
});
