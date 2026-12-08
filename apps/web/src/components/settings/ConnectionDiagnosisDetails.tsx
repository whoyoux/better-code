import { useAtomValue } from "@effect/atom-react";
import {
  AVAILABLE_CONNECTION_STATE,
  presentConnectionDiagnosis,
} from "@better-code/client-runtime/connection";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";

import { APP_VERSION } from "~/branding";
import { environmentCatalog } from "~/connection/catalog";
import type { EnvironmentPresentation } from "~/state/environments";

/** The failure headline alone, for banners outside Settings. */
export function ConnectionDiagnosisHeadline({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  const m = useMessages();
  const state = AsyncResult.getOrElse(
    useAtomValue(environmentCatalog.stateAtom(environment.environmentId)),
    () => AVAILABLE_CONNECTION_STATE,
  );
  const phase = environment.connection.phase;
  const diagnosis =
    environment.entry.enabled && phase !== "connected" && phase !== "unsupported"
      ? presentConnectionDiagnosis(
          {
            hostLabel: environment.label,
            state,
            clientVersion: APP_VERSION,
            serverVersion: environment.serverConfig?.environment.serverVersion,
          },
          m,
        )
      : null;
  return diagnosis?.headline ?? null;
}
