import type { AcpRegistryRuntimeIntegration } from "@better-code/provider-acp-registry/server";
import * as Net from "@better-code/shared/Net";
import { AcpTransportError } from "effect-acp/errors";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Sse from "effect/encoding/Sse";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

const QuestionAsked = Schema.fromJsonString(
  Schema.Struct({
    directory: Schema.String,
    payload: Schema.Struct({
      type: Schema.Literal("question.asked"),
      properties: Schema.Struct({
        id: Schema.String,
        sessionID: Schema.String,
        questions: Schema.Array(
          Schema.Struct({
            header: Schema.String,
            question: Schema.String,
            options: Schema.Array(
              Schema.Struct({ label: Schema.String, description: Schema.String }),
            ),
            multiple: Schema.optionalKey(Schema.Boolean),
            custom: Schema.optionalKey(Schema.Boolean),
          }),
        ),
      }),
    }),
  }),
);
const decodeQuestion = Schema.decodeUnknownOption(QuestionAsked);

type QuestionEvent = typeof QuestionAsked.Type;
type Runtime = Effect.Success<ReturnType<AcpRegistryRuntimeIntegration>>;
type ElicitationHandler = Parameters<Runtime["handleElicitation"]>[0];

function formSchema(questions: QuestionEvent["payload"]["properties"]["questions"]) {
  const properties: Record<string, Schema.Json> = {};
  const required: string[] = [];
  for (const [index, question] of questions.entries()) {
    const id = `q${index}`;
    const title = question.header;
    const description = question.question;
    const options = question.options.map((option) => ({
      const: option.label,
      title: option.label,
      description: option.description,
    }));
    if (options.length === 0) {
      properties[id] = { type: "string", title, description };
      continue;
    }
    properties[id] = question.multiple
      ? { type: "array", title, description, items: { anyOf: options } }
      : { type: "string", title, description, oneOf: options };
    if (question.custom !== false) {
      properties[`${id}_other`] = { type: "string", title, description: "Type your own answer" };
    } else if (!question.multiple) {
      required.push(id);
    }
  }
  return { type: "object" as const, properties, required };
}

const isFormContent = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

function answerList(value: unknown): string[] {
  if (typeof value === "string") return value.length > 0 ? [value] : [];
  return Array.isArray(value) ? value.filter((answer) => typeof answer === "string") : [];
}

export const makeKiloQuestionRuntime: AcpRegistryRuntimeIntegration = Effect.fn(
  "KiloQuestions.makeRuntime",
)(function* (options, makeRuntime) {
  const random = yield* SecureRandom.SecureRandom;
  const password = Buffer.from(yield* random.randomBytes(32)).toString("hex");
  const port = yield* Net.make()
    .reserveLoopbackPort()
    .pipe(
      Effect.mapError(
        (cause) => new AcpTransportError({ detail: "Could not start Kilo's question API", cause }),
      ),
    );
  const runtime = yield* makeRuntime({
    ...options,
    spawn: {
      ...options.spawn,
      args: [...options.spawn.args, "--hostname", "127.0.0.1", "--port", String(port), "--no-mdns"],
      env: {
        ...options.spawn.env,
        KILO_SERVER_USERNAME: "kilo",
        KILO_SERVER_PASSWORD: password,
        KILO_ENABLE_QUESTION_TOOL: "1",
      },
    },
  });

  const origin = `http://127.0.0.1:${port}`;
  const authorization = `Basic ${Buffer.from(`kilo:${password}`).toString("base64")}`;
  let sessionId: string | undefined;
  let handleElicitation: ElicitationHandler | undefined;

  function rememberSession<R, E, A extends { readonly sessionId: string }>(
    effect: Effect.Effect<A, E, R>,
  ) {
    return effect.pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          sessionId = result.sessionId;
        }),
      ),
    );
  }

  const relayQuestion = Effect.fn("KiloQuestions.relayQuestion")(function* (
    event: QuestionEvent,
    handle: ElicitationHandler,
    client: HttpClient.HttpClient,
  ) {
    const { id, sessionID, questions } = event.payload.properties;
    const requestId = `kilo-question:${id}`;
    const method = "elicitation/create";
    const params = {
      sessionId: sessionID,
      mode: "form" as const,
      message: questions[0]?.question ?? "Question",
      requestedSchema: formSchema(questions),
    };
    yield* options.onIncomingRequest?.(requestId, method, params) ?? Effect.void;
    const response = yield* handle(params, { requestId, method }).pipe(
      Effect.tapError(
        (error) => options.onOutgoingResponseFailure?.(requestId, error) ?? Effect.void,
      ),
    );
    yield* Effect.gen(function* () {
      const content =
        response.action === "accept" && isFormContent(response.content)
          ? response.content
          : undefined;
      const accepted = content !== undefined;
      const url = `${origin}/question/${encodeURIComponent(id)}/${accepted ? "reply" : "reject"}`;
      const request = HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeader("authorization", authorization),
        HttpClientRequest.setUrlParam("directory", event.directory),
      );
      const reply = yield* client
        .execute(
          accepted
            ? request.pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  answers: questions.map((_, index) => [
                    ...answerList(content[`q${index}`]),
                    ...answerList(content[`q${index}_other`]),
                  ]),
                }),
              )
            : request,
        )
        .pipe(Effect.interruptible, Effect.timeout("10 seconds"));
      if (!accepted && reply.status === 404) return;
      yield* HttpClientResponse.filterStatusOk(reply);
    }).pipe(
      Effect.mapError(
        (cause) => new AcpTransportError({ detail: "Could not deliver the answer to Kilo", cause }),
      ),
      Effect.tapError(
        (error) => options.onOutgoingResponseFailure?.(requestId, error) ?? Effect.void,
      ),
      Effect.andThen(options.onOutgoingResponse?.(requestId) ?? Effect.void),
      // The ACP prompt can end as soon as Kilo receives the reply, before the HTTP response arrives.
      Effect.uninterruptible,
    );
  });

  return {
    ...runtime,
    start: () => rememberSession(runtime.start()),
    newSession: (...args) => rememberSession(runtime.newSession(...args)),
    loadSession: (...args) => rememberSession(runtime.loadSession(...args)),
    resumeSession: (...args) => rememberSession(runtime.resumeSession(...args)),
    forkSession: (...args) => rememberSession(runtime.forkSession(...args)),
    handleElicitation: (handler) =>
      runtime.handleElicitation(handler).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            handleElicitation = handler;
          }),
        ),
      ),
    prompt: Effect.fn("KiloQuestions.prompt")(
      function* (...args: Parameters<Runtime["prompt"]>) {
        const handle = handleElicitation;
        const targetSession = sessionId;
        if (handle === undefined || targetSession === undefined)
          return yield* runtime.prompt(...args);
        const client = yield* HttpClient.HttpClient;
        const response = yield* HttpClient.withScope(client)
          .get(`${origin}/global/event`, {
            headers: { authorization, accept: "text/event-stream" },
          })
          .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk), Effect.timeout("5 seconds"));
        const events = response.stream.pipe(
          Stream.decodeText(),
          Stream.pipeThroughChannel(Sse.decode()),
          Stream.runForEach(({ data }) => {
            const event = decodeQuestion(data);
            return event._tag === "Some" &&
              event.value.payload.properties.sessionID === targetSession
              ? relayQuestion(event.value, handle, client)
              : Effect.void;
          }),
          Effect.andThen(
            new AcpTransportError({
              detail: "Kilo's question event stream closed",
              cause: undefined,
            }),
          ),
        );
        return yield* Effect.raceFirst(runtime.prompt(...args), events);
      },
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.mapError(
        (cause) => new AcpTransportError({ detail: "Kilo's question connection failed", cause }),
      ),
    ),
  };
});
