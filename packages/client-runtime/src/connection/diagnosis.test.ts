import { EnvironmentAuthInvalidError } from "@better-code/contracts";
import { describe, expect, it } from "@effect/vitest";

import { presentConnectionDiagnosis } from "./diagnosis.ts";
import { mapRemoteEnvironmentError } from "./errors.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
  type ConnectionAttemptError,
  type SupervisorConnectionState,
} from "./model.ts";
import { RemoteEnvironmentAuthFetchError } from "../rpc/http.ts";

const backoff = (lastFailure: ConnectionAttemptError): SupervisorConnectionState => ({
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "backoff",
  attempt: 3,
  lastFailure,
  retryAt: Date.UTC(2026, 9, 19, 12, 0, 30),
});

const diagnose = (state: SupervisorConnectionState) =>
  presentConnectionDiagnosis({ hostLabel: "WSL", state });

const results = (state: SupervisorConnectionState) =>
  diagnose(state)?.hops.map((hop) => `${hop.hop}:${hop.result}`);

const unreachable = () =>
  mapRemoteEnvironmentError(
    new RemoteEnvironmentAuthFetchError({ message: "Failed to fetch", cause: new TypeError() }),
  );

describe("presentConnectionDiagnosis", () => {
  it("returns nothing while nothing has failed", () => {
    expect(diagnose(AVAILABLE_CONNECTION_STATE)).toBeNull();
  });

  it("names Better Code on the host when it does not answer", () => {
    const diagnosis = diagnose(backoff(unreachable()));
    expect(diagnosis?.headline).toBe("Better Code on WSL did not answer");
    expect(results(backoff(unreachable()))).toEqual(["device:ok", "server:failed"]);
    expect(diagnosis?.steps.join(" ")).toContain("Make sure Better Code is running on WSL");
    expect(diagnosis?.facts.map(([label]) => label)).toContain("Attempts");
  });

  it("reports this device as offline before any other hop", () => {
    const state = { ...backoff(unreachable()), network: "offline" as const };
    expect(diagnose(state)?.headline).toBe("This device is offline");
    expect(results(state)?.[0]).toBe("device:failed");
  });

  it("tells a host that refused this device's login to restart, not to start Better Code", () => {
    const failure = mapRemoteEnvironmentError(
      new EnvironmentAuthInvalidError({
        code: "auth_invalid",
        reason: "invalid_credential",
        traceId: "trace-1",
      }),
    );
    const diagnosis = diagnose(backoff(failure));
    expect(diagnosis?.headline).toBe("Better Code on WSL did not accept this device");
    expect(diagnosis?.steps.join(" ")).not.toContain("Make sure Better Code is running");
    expect(diagnosis?.facts).toContainEqual(["Trace ID", "trace-1"]);
  });

  it("does not report hops as working when the failure names none", () => {
    const failure = new ConnectionBlockedError({
      reason: "configuration",
      detail: "Something went wrong.",
    });
    expect(results(backoff(failure))).not.toContainEqual(expect.stringMatching(/:ok$/));
  });

  it("asks to update an outdated host", () => {
    const failure = new ConnectionBlockedError({
      reason: "unsupported",
      detail: "Update Better Code on WSL.",
      serverUpdateRequired: true,
    });
    expect(diagnose(backoff(failure))?.headline).toBe("WSL runs an older Better Code");
  });
});
