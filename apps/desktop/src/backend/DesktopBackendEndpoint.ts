import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

const LOOPBACK_HOST = "127.0.0.1";

export interface DesktopBackendEndpointConfig {
  readonly port: number;
  readonly bindHost: string;
  readonly httpBaseUrl: URL;
}

const loopbackConfig = (port: number): DesktopBackendEndpointConfig => ({
  port,
  bindHost: LOOPBACK_HOST,
  httpBaseUrl: new URL(`http://${LOOPBACK_HOST}:${port}`),
});

export class DesktopBackendEndpoint extends Context.Service<
  DesktopBackendEndpoint,
  {
    readonly current: Effect.Effect<DesktopBackendEndpointConfig>;
    readonly configure: (port: number) => Effect.Effect<DesktopBackendEndpointConfig>;
  }
>()("@better-code/desktop/backend/DesktopBackendEndpoint") {}

export const layer = Layer.effect(
  DesktopBackendEndpoint,
  Effect.gen(function* () {
    const ref = yield* Ref.make(loopbackConfig(0));
    return DesktopBackendEndpoint.of({
      current: Ref.get(ref),
      configure: Effect.fn("desktop.backendEndpoint.configure")(function* (port) {
        const config = loopbackConfig(port);
        yield* Ref.set(ref, config);
        return config;
      }),
    });
  }),
);
