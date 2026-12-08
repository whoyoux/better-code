import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";

export const layer = Layer.effect(
  McpHttpServer.McpClientAuthenticator,
  Effect.gen(function* () {
    const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const environmentId = yield* environment.getEnvironmentId;
    return McpHttpServer.McpClientAuthenticator.of({
      authenticate: Effect.fn("McpHttpServer.McpClientAuthenticator.authenticate")(
        function (request) {
          return environmentAuth.authenticateMcpClient(request).pipe(
            Effect.flatMap((client) =>
              Clock.currentTimeMillis.pipe(
                Effect.map((issuedAt): McpInvocationContext.McpInvocationScope => ({
                  environmentId,
                  requestNamespace: `client:${client.sessionId}`,
                  thread: undefined,
                  client: {
                    sessionId: client.sessionId,
                    label: client.label,
                    access: client.access,
                  },
                  capabilities: new Set<McpInvocationContext.McpCapability>([
                    "orchestration",
                    "worktree",
                    "pull-requests",
                  ]),
                  issuedAt,
                })),
              ),
            ),
            Effect.catch((error) =>
              (EnvironmentAuth.isServerAuthCredentialError(error)
                ? Effect.void
                : Effect.logWarning("MCP client authentication failed.", { cause: error })
              ).pipe(Effect.as(undefined)),
            ),
          );
        },
      ),
    });
  }),
);
