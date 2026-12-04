import * as Schema from "effect/Schema";

/** Thrown when the app cannot sign in to its own local server; the root error view offers a retry. */
export class LocalServerAuthError extends Schema.TaggedError<LocalServerAuthError>()(
  "LocalServerAuthError",
  { message: Schema.String },
) {}

/** Better Code only talks to the server on this computer, so an unauthenticated app is an error. */
export function requireLocalServerAuth(authGateState: {
  readonly status: string;
  readonly errorMessage?: string;
}): void {
  if (authGateState.status === "authenticated" || authGateState.status === "hosted-static") return;
  throw new LocalServerAuthError({
    message: authGateState.errorMessage
      ? `Better Code could not sign in to its local server: ${authGateState.errorMessage}`
      : "Better Code could not sign in to its local server.",
  });
}
