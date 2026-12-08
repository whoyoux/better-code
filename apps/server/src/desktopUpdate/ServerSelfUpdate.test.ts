import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as DesktopAppUpdate from "./DesktopAppUpdate.ts";
import * as ServerSelfUpdate from "./ServerSelfUpdate.ts";

const makeSelfUpdate = (input: {
  readonly mode: "web" | "desktop";
  readonly desktopAppUpdate: DesktopAppUpdate.DesktopAppUpdate["Service"];
}) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* ServerSelfUpdate.make().pipe(
      Effect.provideService(ServerConfig.ServerConfig, { ...config, mode: input.mode }),
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        ServerConfig.layerTest(process.cwd(), { prefix: "server-self-update-test-" }),
        Layer.succeed(DesktopAppUpdate.DesktopAppUpdate, input.desktopAppUpdate),
        ManagedPolicy.layerTest(),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  );

const unexpectedDesktopUpdate: DesktopAppUpdate.DesktopAppUpdate["Service"] = {
  available: true,
  run: () => Effect.die("unexpected desktop app update run"),
  commit: () => Effect.never,
};

it.effect("delegates updates to the desktop app", () =>
  Effect.gen(function* () {
    const stages: string[] = [];
    const selfUpdate = yield* makeSelfUpdate({
      mode: "desktop",
      desktopAppUpdate: {
        available: true,
        run: (reportProgress) =>
          reportProgress("downloading").pipe(
            Effect.andThen(reportProgress("installing")),
            Effect.as({ targetVersion: "1.2.0", method: "desktop-app" as const }),
          ),
        commit: () => Effect.never,
      },
    });
    const result = yield* selfUpdate.update({ targetVersion: "1.1.0" }, (stage) =>
      Effect.sync(() => void stages.push(stage)),
    );
    expect(result).toEqual({ targetVersion: "1.2.0", method: "desktop-app" });
    expect(stages).toEqual(["downloading", "installing"]);
  }),
);

it.effect("refuses to update a server the desktop app does not run", () =>
  Effect.gen(function* () {
    const selfUpdate = yield* makeSelfUpdate({
      mode: "web",
      desktopAppUpdate: unexpectedDesktopUpdate,
    });
    const error = yield* selfUpdate.update({ targetVersion: "1.1.0" }).pipe(Effect.flip);
    expect(error.reason).toContain("desktop app");
  }),
);
