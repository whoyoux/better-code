import { EnvironmentId, ORCHESTRATION_PROTOCOL_VERSION } from "@better-code/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ConnectionResolver from "./resolver.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import { BearerConnectionTarget, PrimaryConnectionTarget, type ConnectionTarget } from "./model.ts";
import * as RpcHttp from "../rpc/http.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");

function catalogEntry(
  target: ConnectionTarget,
  profile: Option.Option<BearerConnectionProfile> = Option.none(),
): ConnectionCatalogEntry {
  return { target, profile, enabled: true };
}

const makeDependencies = Effect.fn("TestConnectionResolver.makeDependencies")((options?: {
  readonly credentials?: ReadonlyArray<readonly [string, BearerConnectionCredential]>;
  readonly primaryBearerToken?: string;
  readonly descriptorProtocolVersion?: number | null | undefined;
}) => {
  const remote = RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization.of({
    authorizeBearer: (input) =>
      Effect.succeed({
        environmentId: input.expectedEnvironmentId,
        label: "Authorized bearer environment",
        httpBaseUrl: input.httpBaseUrl,
        socketUrl: "ws://authorized.example.test/ws?wsTicket=bearer",
        httpAuthorization: {
          _tag: "Bearer" as const,
          token: input.bearerToken,
        },
      }),
  });

  const layerDependencies = Layer.mergeAll(
    RpcHttp.layerRemoteHttpClient((() =>
      Promise.resolve(
        Response.json({
          environmentId: ENVIRONMENT_ID,
          label: "Compatible environment",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0-test",
          ...(options?.descriptorProtocolVersion === undefined
            ? { orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION }
            : options.descriptorProtocolVersion === null
              ? {}
              : { orchestrationProtocolVersion: options.descriptorProtocolVersion }),
          capabilities: { repositoryIdentity: true },
        }),
      )) satisfies typeof fetch),
    ConnectionCredentialStore.layerMemory(options?.credentials),
    Layer.succeed(
      ClientCapabilities.PrimaryEnvironmentAuth,
      ClientCapabilities.PrimaryEnvironmentAuth.of({
        bearerToken: Effect.succeed(Option.fromNullishOr(options?.primaryBearerToken)),
      }),
    ),
    Layer.succeed(
      ClientCapabilities.ClientPresentation,
      ClientCapabilities.ClientPresentation.of({
        metadata: { label: "Test Client", deviceType: "desktop", surface: "web" },
      }),
    ),
    Layer.succeed(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization, remote),
  );

  return Effect.succeed(ConnectionResolver.layer.pipe(Layer.provide(layerDependencies)));
});

describe("ConnectionResolver", () => {
  it.effect("blocks an old host during discovery before opening orchestration RPC", () =>
    Effect.gen(function* () {
      const layerBroker = yield* makeDependencies({ descriptorProtocolVersion: null });
      const broker = yield* ConnectionResolver.ConnectionResolver.pipe(Effect.provide(layerBroker));
      const target = new PrimaryConnectionTarget({
        environmentId: ENVIRONMENT_ID,
        label: "Primary",
        httpBaseUrl: "http://127.0.0.1:3777",
        wsBaseUrl: "ws://127.0.0.1:3777",
      });

      const error = yield* Effect.flip(broker.prepare(catalogEntry(target)));

      expect(error).toMatchObject({ reason: "unsupported" });
      expect(error.message).toContain("Update Better Code on Compatible environment");
    }),
  );

  it.effect("prepares a primary environment without remote capabilities", () =>
    Effect.gen(function* () {
      const layerBroker = yield* makeDependencies();
      const broker = yield* ConnectionResolver.ConnectionResolver.pipe(Effect.provide(layerBroker));
      const target = new PrimaryConnectionTarget({
        environmentId: ENVIRONMENT_ID,
        label: "Primary",
        httpBaseUrl: "http://127.0.0.1:3777",
        wsBaseUrl: "ws://127.0.0.1:3777",
      });

      expect(yield* broker.prepare(catalogEntry(target))).toEqual({
        environmentId: ENVIRONMENT_ID,
        label: "Primary",
        httpBaseUrl: "http://127.0.0.1:3777",
        socketUrl:
          "ws://127.0.0.1:3777/ws?clientSurface=web&clientDeviceType=desktop&connectionMethod=direct&orchestrationProtocol=2&clientCapabilities=settingsSecretReferences%2ChttpUsageLimitSources",
        httpAuthorization: null,
        target,
        // The shell reads the server's build and shell flags here before the socket opens.
        descriptor: {
          environmentId: ENVIRONMENT_ID,
          label: "Compatible environment",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: { repositoryIdentity: true },
        },
      });
    }),
  );

  it.effect("authorizes a platform bearer environment with its stored token", () =>
    Effect.gen(function* () {
      const target = new BearerConnectionTarget({
        environmentId: ENVIRONMENT_ID,
        label: "WSL",
        connectionId: "wsl-1",
      });
      const profile = new BearerConnectionProfile({
        connectionId: target.connectionId,
        environmentId: ENVIRONMENT_ID,
        label: "WSL",
        httpBaseUrl: "http://127.0.0.1:4010",
        wsBaseUrl: "ws://127.0.0.1:4010",
      });
      const layerBroker = yield* makeDependencies({
        credentials: [
          [target.connectionId, new BearerConnectionCredential({ token: "wsl-token" })],
        ],
      });
      const broker = yield* ConnectionResolver.ConnectionResolver.pipe(Effect.provide(layerBroker));

      const prepared = yield* broker.prepare(catalogEntry(target, Option.some(profile)));

      expect(prepared.httpAuthorization).toEqual({ _tag: "Bearer", token: "wsl-token" });
      expect(prepared.socketUrl).toContain("wsTicket=bearer");
    }),
  );

  it.effect("blocks a bearer environment whose token is missing", () =>
    Effect.gen(function* () {
      const target = new BearerConnectionTarget({
        environmentId: ENVIRONMENT_ID,
        label: "WSL",
        connectionId: "wsl-1",
      });
      const profile = new BearerConnectionProfile({
        connectionId: target.connectionId,
        environmentId: ENVIRONMENT_ID,
        label: "WSL",
        httpBaseUrl: "http://127.0.0.1:4010",
        wsBaseUrl: "ws://127.0.0.1:4010",
      });
      const layerBroker = yield* makeDependencies();
      const broker = yield* ConnectionResolver.ConnectionResolver.pipe(Effect.provide(layerBroker));

      const error = yield* Effect.flip(broker.prepare(catalogEntry(target, Option.some(profile))));

      expect(error).toMatchObject({ _tag: "ConnectionBlockedError", reason: "authentication" });
    }),
  );
});
