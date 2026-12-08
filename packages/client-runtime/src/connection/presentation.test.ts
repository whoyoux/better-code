import { EnvironmentId } from "@better-code/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { BearerConnectionProfile, type ConnectionCatalogEntry } from "./catalog.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "./model.ts";
import {
  connectionStatusText,
  connectionStatusTitle,
  localEnvironmentMcpUrl,
  presentConnectionState,
} from "./presentation.ts";

const TARGET = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "WSL",
  connectionId: "connection-1",
});

const ENTRY: ConnectionCatalogEntry = {
  target: TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: TARGET.connectionId,
      environmentId: TARGET.environmentId,
      label: TARGET.label,
      httpBaseUrl: "http://127.0.0.1:4000",
      wsBaseUrl: "ws://127.0.0.1:4000",
    }),
  ),
  enabled: true,
};

function supervisorState(overrides: Partial<SupervisorConnectionState>): SupervisorConnectionState {
  return {
    desired: true,
    network: "online",
    phase: "connecting",
    stage: "preparing",
    attempt: 1,
    generation: 0,
    lastFailure: null,
    retryAt: null,
    ...overrides,
  };
}

describe("connection presentation", () => {
  it("offers a platform bearer environment's own loopback address", () => {
    expect(localEnvironmentMcpUrl({ entry: ENTRY })).toBe("http://127.0.0.1:4000/mcp");
  });

  it("offers loopback and https, but never a plain-http LAN address", () => {
    const primary = new PrimaryConnectionTarget({
      environmentId: TARGET.environmentId,
      label: "This machine",
      httpBaseUrl: "http://127.0.0.1:3773",
      wsBaseUrl: "ws://127.0.0.1:3773",
    });
    const entry: ConnectionCatalogEntry = {
      ...ENTRY,
      target: primary,
      profile: Option.none(),
    };

    expect(localEnvironmentMcpUrl({ entry })).toBe("http://127.0.0.1:3773/mcp");

    const lan: ConnectionCatalogEntry = {
      ...entry,
      target: new PrimaryConnectionTarget({
        environmentId: TARGET.environmentId,
        label: "This machine",
        httpBaseUrl: "http://192.168.4.53:3773",
        wsBaseUrl: "ws://192.168.4.53:3773",
      }),
    };
    expect(localEnvironmentMcpUrl({ entry: lan })).toBeNull();
  });

  it("distinguishes initial connection, reconnect, and retry errors", () => {
    expect(presentConnectionState(supervisorState({ phase: "connecting", attempt: 1 }))).toEqual({
      phase: "connecting",
      error: null,
      traceId: null,
    });
    expect(
      presentConnectionState(
        supervisorState({
          phase: "connecting",
          attempt: 2,
          lastFailure: new ConnectionTransientError({
            reason: "transport",
            detail: "Socket closed.",
            traceId: "trace-previous",
          }),
        }),
      ),
    ).toEqual({
      phase: "reconnecting",
      error: "Socket closed.",
      traceId: "trace-previous",
    });
    expect(
      presentConnectionState(
        supervisorState({
          phase: "backoff",
          attempt: 2,
          retryAt: 1,
          lastFailure: new ConnectionTransientError({
            reason: "transport",
            detail: "Disconnected.",
            traceId: "trace-1",
          }),
        }),
      ),
    ).toEqual({
      phase: "reconnecting",
      error: "Disconnected.",
      traceId: "trace-1",
    });
    const failedReconnect = presentConnectionState(
      supervisorState({
        phase: "backoff",
        attempt: 2,
        retryAt: 1,
        lastFailure: new ConnectionTransientError({ reason: "transport", detail: "Closed." }),
      }),
    );
    expect(connectionStatusText(failedReconnect)).toBe(
      "Failed to connect. Reconnecting... Reason: Closed.",
    );
    expect(connectionStatusTitle(failedReconnect)).toBe("Failed to connect. Reconnecting...");
  });

  it("preserves an explicitly available environment while offline", () => {
    expect(
      presentConnectionState(
        supervisorState({
          desired: false,
          network: "offline",
          phase: "available",
          stage: null,
          attempt: 0,
        }),
      ),
    ).toEqual({
      phase: "available",
      error: null,
      traceId: null,
    });
  });
});
