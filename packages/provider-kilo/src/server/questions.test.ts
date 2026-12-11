import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AcpRegistryRuntimeIntegration } from "@better-code/provider-acp-registry/server";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";

import { makeKiloQuestionRuntime } from "./questions.ts";

type Runtime = Effect.Success<ReturnType<AcpRegistryRuntimeIntegration>>;

const questionEvent = {
  directory: "C:/project with spaces",
  payload: {
    type: "question.asked",
    properties: {
      id: "que_rollout",
      sessionID: "test-session",
      questions: [
        {
          header: "Rollout",
          question: "Which rollout should we use?",
          options: [
            { label: "Staged", description: "Start internally" },
            { label: "Gradual", description: "Increase traffic over time" },
            { label: "All at once", description: "Enable it for everyone" },
          ],
        },
      ],
    },
  },
};

it.live("routes a native Kilo question and acknowledges custom text after Kilo accepts it", () =>
  Effect.gen(function* () {
    let reply: unknown;
    const acknowledged = yield* Deferred.make<string>();
    const eventFrame = `data: ${JSON.stringify(questionEvent)}\n\n`;
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      assert.equal(url.hostname, "127.0.0.1");
      assert.match(request.headers.get("authorization") ?? "", /^Basic /);
      if (url.pathname === "/global/event") {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(eventFrame));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      assert.equal(url.pathname, "/question/que_rollout/reply");
      assert.equal(url.searchParams.get("directory"), questionEvent.directory);
      reply = await request.json();
      return Response.json(true);
    };
    const fakeRuntime = {
      start: () =>
        Effect.succeed({
          sessionId: "test-session",
          initializeResult: { protocolVersion: 1 },
          sessionSetupResult: { sessionId: "test-session" },
          modelConfigId: undefined,
        }),
      handleElicitation: () => Effect.void,
      prompt: () =>
        Deferred.await(acknowledged).pipe(Effect.as({ stopReason: "end_turn" as const })),
    } satisfies Pick<Runtime, "start" | "handleElicitation" | "prompt">;
    const runtime = yield* makeKiloQuestionRuntime(
      {
        cwd: questionEvent.directory,
        spawn: { command: "kilo", args: ["acp"] },
        clientInfo: { name: "test", version: "0" },
        onOutgoingResponse: (id) => Deferred.succeed(acknowledged, id).pipe(Effect.asVoid),
      },
      () => Effect.succeed(fakeRuntime as unknown as Runtime),
    );
    yield* runtime.start();
    yield* runtime.handleElicitation((request) => {
      assert(request.mode === "form");
      assert.nestedProperty(request.requestedSchema, "properties.q0_other");
      return Effect.succeed({
        action: "accept",
        content: { q0_other: "Run an internal pilot first." },
      });
    });
    const result = yield* runtime
      .prompt({ prompt: [] })
      .pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
    assert.equal(result.stopReason, "end_turn");
    assert.deepEqual(reply, { answers: [["Run an internal pilot first."]] });
    assert.equal(yield* Deferred.await(acknowledged), "kilo-question:que_rollout");
  }).pipe(Effect.provide([NodeServices.layer, NodeCrypto.layer])),
);
