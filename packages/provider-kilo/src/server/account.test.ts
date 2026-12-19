import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { kiloAccountFromProfile, probeKiloAccount } from "./account.ts";

const checkedAt = "2026-12-05T08:00:00.000Z";

describe("kiloAccountFromProfile", () => {
  // Shape of `kilo profile --json` in Kilo CLI 7.8.32.
  it.each([0, 1234.5])("reads a team's balance of %s and the signed-in member", (balance) => {
    const stdout = JSON.stringify(
      {
        name: "Dev",
        email: "dev@example.com",
        team: "Acme",
        organizationId: "org_123",
        balance,
      },
      null,
      2,
    );
    assert.deepEqual(kiloAccountFromProfile({ code: 0, stdout, stderr: "" }, checkedAt), {
      usageLimits: {
        checkedAt,
        windows: [],
        balance: { amount: balance, currency: "USD", label: "Acme" },
      },
      auth: {
        status: "authenticated",
        email: "dev@example.com",
        label: "Acme",
        workspaceId: "org_123",
      },
    });
  });

  it.each([0, 12])("only shows a personal balance of %s when funded", (balance) => {
    const stdout = JSON.stringify({
      name: null,
      email: "dev@example.com",
      team: "Personal",
      organizationId: null,
      balance,
    });
    const account = kiloAccountFromProfile({ code: 0, stdout, stderr: "" }, checkedAt);
    assert.deepEqual(
      account.usageLimits.balance,
      balance > 0 ? { amount: balance, currency: "USD", label: "Personal" } : undefined,
    );
    assert.deepEqual(account.auth, {
      status: "authenticated",
      email: "dev@example.com",
      label: "Personal",
    });
  });

  // Recorded from Kilo CLI 7.8.32 with no Kilo login.
  it("shows no balance without a Kilo login and asks to sign in", () => {
    const stderr = "\u001b[91m\u001b[1mError: \u001b[0mNot authenticated with Kilo Gateway\n";
    assert.deepEqual(kiloAccountFromProfile({ code: 1, stdout: "", stderr }, checkedAt), {
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "unsupported",
          message: "Sign in to Kilo to see your credit balance.",
        },
      },
      auth: { status: "unauthenticated" },
    });
  });

  it("treats an expired login apart from a failed read", () => {
    const expired = kiloAccountFromProfile(
      {
        code: 1,
        stdout: "",
        stderr:
          "Error: Your Kilo login has expired or was revoked. Run `kilo auth login` to sign in again.",
      },
      checkedAt,
    );
    assert.equal(expired.usageLimits.unavailable?.reason, "unsupported");
    assert.equal(expired.auth?.status, "unauthenticated");
    const failed = kiloAccountFromProfile(
      { code: 1, stdout: "", stderr: "Error: Could not load your Kilo profile" },
      checkedAt,
    );
    assert.equal(failed.usageLimits.unavailable?.reason, "probeFailed");
    assert.isUndefined(failed.auth);
    assert.equal(
      kiloAccountFromProfile(undefined, checkedAt).usageLimits.unavailable?.reason,
      "probeFailed",
    );
    assert.equal(
      kiloAccountFromProfile({ code: 0, stdout: "not json", stderr: "" }, checkedAt).usageLimits
        .unavailable?.reason,
      "probeFailed",
    );
  });
});

it.layer(NodeServices.layer)("probeKiloAccount", (it) => {
  it.effect("runs Kilo's own profile command, never anything else", () =>
    Effect.gen(function* () {
      const launches: Array<{ command: string; args: ReadonlyArray<string> }> = [];
      const spawner = ChildProcessSpawner.make((command) => {
        if (ChildProcess.isStandardCommand(command)) {
          launches.push({ command: command.command, args: command.args.map(String) });
        }
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.encodeText(
              Stream.make(
                '{"name":null,"email":"dev@example.com","team":"Acme","organizationId":"org_1","balance":12}\n',
              ),
            ),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });
      const account = yield* probeKiloAccount({
        executable: "/managed/kilo",
        environment: {},
        cwd: "/work",
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      assert.deepEqual(launches, [
        { command: "/managed/kilo", args: ["profile", "--json", "--pure"] },
      ]);
      assert.deepEqual(account.usageLimits.balance, { amount: 12, currency: "USD", label: "Acme" });
    }),
  );
});
