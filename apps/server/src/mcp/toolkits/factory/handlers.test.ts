import {
  EnvironmentId,
  type Factory,
  type FactoryCommand,
  type FactoryThreadUsage,
  FactoryId,
  type ModelSelection,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
} from "@better-code/contracts";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer } from "effect/ai";

import { FactoryBoard } from "../../../factory/factoryBoard.ts";
import * as FactoryCheckouts from "../../../factory/FactoryCheckouts.ts";
import * as FactoryService from "../../../factory/FactoryService.ts";
import * as FactoryStore from "../../../factory/FactoryStore.ts";
import * as FactoryUsage from "../../../factory/FactoryUsage.ts";
import Migration0135 from "../../../persistence/Migrations/135_Factories.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";

const orchestrator = ThreadId.make("orchestrator");
const kilo = ProviderInstanceId.make("kilo");
const model = (name: string, effort?: string) => ({
  providerInstanceId: "kilo",
  model: name,
  ...(effort === undefined ? {} : { options: [{ id: "effort", value: effort }] }),
});
const selection = (name: string, effort?: string): ModelSelection => ({
  instanceId: kilo,
  model: name,
  ...(effort === undefined ? {} : { options: [{ id: "effort", value: effort }] }),
});

const usage: ReadonlyArray<FactoryThreadUsage> = [
  {
    threadId: orchestrator,
    agentThreadId: orchestrator,
    role: "orchestrator",
    taskNumber: null,
    stageNumber: null,
    source: "history",
    rows: [
      {
        sessionId: "session",
        attempt: null,
        model: "small",
        tokens: null,
        amount: 0.25,
        currency: "USD",
        costSource: "providerReported",
      },
    ],
    gap: null,
    readAt: "2026-12-27T10:00:00.000Z",
  },
];

const withoutGit = ThreadId.make("without-git");
const factoryAgent = ThreadId.make("factory-agent");

const layerTest = McpHttpServer.layerFactoryToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadShell: (threadId) => {
        const shell = McpToolAccessTestkit.liveThreadShell(threadId);
        return Effect.succeed({
          ...shell,
          worktreePath: threadId,
          lineage: { ...shell.lineage, workflowStep: threadId === factoryAgent },
        });
      },
    }),
  ),
  Layer.provide(
    Layer.mock(FactoryCheckouts.FactoryCheckouts)({
      hasCommit: (_project, cwd) => Effect.succeed(cwd !== withoutGit),
    }),
  ),
  Layer.provide(
    Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
      resolveModel: (_scope, target) =>
        target.model === "missing"
          ? Effect.fail(
              new OrchestratorMcpFailure({
                code: "model_unavailable",
                message: "Model missing is not advertised.",
              }),
            )
          : Effect.succeed({
              instanceId: target.providerInstanceId ?? kilo,
              model: target.model ?? "",
              ...(target.options === undefined ? {} : { options: target.options }),
            }),
    }),
  ),
  Layer.provide(
    Layer.unwrap(
      Effect.map(PubSub.unbounded<FactoryId>(), (changes) =>
        Layer.mock(FactoryUsage.FactoryUsage)({ changes, get: () => Effect.succeed(usage) }),
      ),
    ),
  ),
  Layer.provideMerge(FactoryService.layer),
  Layer.provideMerge(FactoryStore.layer),
  Layer.provide(ServerSettings.layerTest({ factoryEnabled: true })),
  Layer.provide(Layer.effectDiscard(Migration0135)),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provideMerge(NodeCrypto.layer),
);

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "factory-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "factory-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const decodeBoard = Schema.decodeUnknownEffect(FactoryBoard);

/** Calls a tool as an agent does. The answer is the board, or the message of a refusal. */
const callAs = Effect.fnUntraced(function* (
  threadId: ThreadId,
  name: string,
  input: Record<string, unknown>,
) {
  const server = yield* McpServer.McpServer;
  return yield* server.callTool({ name, arguments: input }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment"),
      requestNamespace: "session",
      thread: {
        threadId,
        providerSessionId: "session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      issuedAt: 0,
      capabilities: new Set(["orchestration"] as const),
      factory: name !== "factory_create",
      factoryAvailable: true,
    }),
    Effect.provideService(McpSchema.McpServerClient, client),
  );
});
const call = Effect.fnUntraced(function* (name: string, input: Record<string, unknown> = {}) {
  const result = yield* callAs(orchestrator, name, input);
  assert.notStrictEqual(result.isError, true, JSON.stringify(result.content));
  return yield* decodeBoard(result.structuredContent);
});
const refusal = (name: string, input: Record<string, unknown>, threadId = orchestrator) =>
  callAs(threadId, name, input).pipe(
    Effect.map((result) => {
      assert.strictEqual(result.isError, true);
      return JSON.stringify(result.content);
    }),
  );

const task = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Task ${number}`,
  description: `How to do ${number}`,
  acceptanceCriteria: ["It works"],
  difficulty: "easy",
  ...extra,
});
const plan = (...tasks: ReadonlyArray<ReturnType<typeof task>>) => ({
  stages: [{ title: "Export", goal: "Files come out", tasks }],
});

const open = Effect.gen(function* () {
  const factories = yield* FactoryService.FactoryService;
  const { factory } = yield* factories.create({
    projectId: ProjectId.make("project"),
    orchestratorThreadId: orchestrator,
    title: "Invoices",
    goal: "Export invoices",
  });
  return {
    factories,
    factory,
    user: (command: FactoryCommand) => factories.command(factory.id, "user", command),
  };
});
const rules = { easy: model("small", "low"), tester: model("tester"), reviewer: model("reviewer") };

/** A started factory whose first task is being worked on. */
const working = Effect.gen(function* () {
  const opened = yield* open;
  yield* call("factory_plan", { ...plan(task(1), task(2)), userRules: rules });
  yield* opened.user({ type: "factory.start" });
  const { factories, factory } = opened;
  yield* factories.report(factory.id, { type: "task.start", taskNumber: 1 });
  const workerThreadId = ThreadId.make("worker");
  yield* factories.report(factory.id, {
    type: "attempt.thread",
    taskNumber: 1,
    ordinal: 1,
    role: "worker",
    threadId: workerThreadId,
  });
  return { ...opened, workerThreadId };
});

describe("factory tools", () => {
  it.effect("are described within what Claude Code keeps of a description", () =>
    Effect.gen(function* () {
      const { tools } = yield* McpServer.McpServer;
      assert.deepStrictEqual(
        tools.map(({ tool }) => tool.name),
        ["factory_create", "factory_read", "factory_plan", "factory_task", "factory_ask"],
      );
      for (const { tool } of tools) {
        assert.isAtMost(Buffer.byteLength(tool.description ?? ""), 2048, tool.name);
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("turn a chat into a factory that the next call can plan", () =>
    Effect.gen(function* () {
      const goal = "Export invoices as CSV, without a new dependency";
      const created = yield* callAs(orchestrator, "factory_create", { title: "Invoices", goal });
      assert.notStrictEqual(created.isError, true, JSON.stringify(created.content));
      const factories = yield* FactoryService.FactoryService;
      const factory = Option.getOrThrow(yield* factories.forThread(orchestrator));
      assert.deepInclude(factory, { title: "Invoices", goal, status: "planning" });
      assert.strictEqual((yield* call("factory_plan", plan(task(1)))).stages.length, 1);
      assert.include(
        yield* refusal("factory_create", { title: "Again", goal }),
        "already runs a factory",
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("make no factory without a commit to start from, or for another factory's agent", () =>
    Effect.gen(function* () {
      const input = { title: "Invoices", goal: "Export invoices" };
      assert.include(yield* refusal("factory_create", input, withoutGit), "at least one commit");
      assert.include(yield* refusal("factory_create", input, factoryAgent), "the user's own");
      assert.deepEqual(yield* (yield* FactoryService.FactoryService).all, []);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("saves a plan and says what still keeps the user from starting it", () =>
    Effect.gen(function* () {
      const { user } = yield* open;
      const draft = yield* call("factory_plan", plan(task(1), task(2, { dependsOn: [1] })));
      assert.include(draft.cannotStart, "No model is chosen. (#1, #2)");
      const ready = yield* call("factory_plan", {
        userRules: { easy: model("small", "low") },
        testerPick: model("tester"),
        reviewerPick: model("reviewer"),
      });
      assert.notProperty(ready, "cannotStart");
      assert.deepStrictEqual(ready.stages[0]?.tasks[1], {
        number: 2,
        title: "Task 2",
        column: "todo",
        difficulty: "easy",
        acceptanceCriteria: ["It works"],
        dependsOn: [1],
        needsHumanReview: false,
        model: model("small", "low") as never,
        modelChosenBy: "rule",
        attemptCount: 0,
      });
      const started = yield* user({ type: "factory.start" });
      assert.strictEqual(started.factory.status, "running");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("changes only the model rules it is given and leaves the others", () =>
    Effect.gen(function* () {
      const { factories, factory } = yield* open;
      yield* call("factory_plan", { userRules: rules });
      yield* call("factory_plan", { userRules: { easy: null, hard: model("large", "high") } });
      const { modelRules } = (yield* factories.get(factory.id)).factory;
      assert.deepStrictEqual(modelRules, {
        hard: selection("large", "high"),
        tester: selection("tester"),
        reviewer: selection("reviewer"),
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("applies nothing of a call that is refused", () =>
    Effect.gen(function* () {
      const { factories, factory } = yield* open;
      const before = yield* factories.get(factory.id);
      const unavailable = { pick: { model: model("missing"), reason: "cheap" } };
      const noModel = yield* refusal("factory_plan", {
        title: "New title",
        ...plan(task(1, unavailable)),
      });
      assert.include(noModel, "Model missing is not advertised.");
      const cycle = yield* refusal("factory_plan", {
        title: "New title",
        ...plan(task(1, { dependsOn: [2] }), task(2, { dependsOn: [1] })),
      });
      assert.include(cycle, "form a cycle");
      assert.deepStrictEqual(yield* factories.get(factory.id), before);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("tells what the user changed since the last read, and what it cost", () =>
    Effect.gen(function* () {
      const { user } = yield* open;
      yield* call("factory_plan", plan(task(1), task(2)));
      const first = yield* call("factory_read");
      assert.deepStrictEqual(first.cost, {
        amounts: [{ currency: "USD", amount: 0.25 }],
        atLeast: false,
        approximate: false,
        limitUsd: null,
        limitReached: false,
      });
      yield* user({
        type: "task.edit",
        taskNumber: 2,
        patch: { cardModel: selection("large") },
      });
      const decided = yield* call("factory_plan", { maxParallelTasks: 2 });
      assert.notProperty(decided, "cursor");
      const second = yield* call("factory_read", { since: first.cursor, tasks: [2] });
      assert.deepStrictEqual(second.userChanges, [
        { kind: "task_edited", stageNumber: 1, taskNumber: 2 },
      ]);
      const [one, two] = second.stages[0]!.tasks;
      assert.notProperty(one, "details");
      assert.strictEqual(two?.details?.description, "How to do 2");
      assert.strictEqual(two?.modelChosenBy, "card");
      const third = yield* call("factory_read", { since: second.cursor });
      assert.deepStrictEqual(third.userChanges, []);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("passes an agent's question on once, and keeps the proposal while it waits", () =>
    Effect.gen(function* () {
      const { factories, factory, workerThreadId } = yield* working;
      const asked = {
        threadId: workerThreadId,
        requestId: RuntimeRequestId.make("question"),
        kind: "question",
      } as const;
      const report = factories.report(factory.id, {
        type: "thread.request",
        threadId: workerThreadId,
        request: asked,
      });
      yield* report;
      const input = { requestId: "question", proposal: "CSV, since the plan names Excel" };
      const passedOn = yield* call("factory_ask", input);
      const waitsFor = { ...asked, proposal: input.proposal };
      assert.deepStrictEqual(passedOn.stages[0]?.tasks[0]?.waitsFor, waitsFor);
      yield* report;
      const later = yield* call("factory_read");
      assert.deepStrictEqual(later.stages[0]?.tasks[0]?.waitsFor, waitsFor);
      assert.include(
        yield* refusal("factory_ask", { ...input, requestId: "other" }),
        "No agent of the factory waits",
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("sends a stuck task back with a note and another model", () =>
    Effect.gen(function* () {
      const { factories, factory } = yield* working;
      yield* factories.report(factory.id, {
        type: "attempt.needsHelp",
        taskNumber: 1,
        ordinal: 1,
        detail: "Which format?",
      });
      const stuck = yield* call("factory_read");
      assert.strictEqual(stuck.stages[0]?.tasks[0]?.attention?.audience, "orchestrator");
      const retried = yield* call("factory_task", {
        action: "retry",
        taskNumber: 1,
        note: "Use CSV",
        model: model("large", "high"),
      });
      const [first] = retried.stages[0]!.tasks;
      assert.notProperty(first, "attention");
      assert.deepStrictEqual(first?.model, model("large", "high") as never);
      const { tasks } = yield* factories.get(factory.id);
      assert.strictEqual(tasks[0]?.retryNote, "Use CSV");
      assert.include(yield* refusal("factory_task", { action: "retry" }), "`taskNumber`");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("leaves to the user what only the user decides", () =>
    Effect.gen(function* () {
      const { factories, factory, user } = yield* working;
      yield* user({ type: "task.stop", taskNumber: 1 });
      assert.include(
        yield* refusal("factory_task", { action: "retry", taskNumber: 1 }),
        "Only the user can do this.",
      );
      const paused = yield* call("factory_task", { action: "pause" });
      assert.strictEqual(paused.status, "paused");
      const { tools } = yield* McpServer.McpServer;
      const offered = JSON.stringify(tools.map(({ tool }) => tool.inputSchema));
      for (const own of ["resume", "approve", "costLimitUsd", "autonomy", "cardModel"]) {
        assert.notInclude(offered, own);
      }
      assert.strictEqual((yield* factories.get(factory.id)).factory.status, "paused");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("work for the factory's own thread alone, also to report after it ended", () =>
    Effect.gen(function* () {
      const { user } = yield* working;
      for (const [name, input] of [
        ["factory_read", {}],
        ["factory_plan", { title: "Mine" }],
        ["factory_task", { action: "pause" }],
      ] as const) {
        assert.include(
          yield* refusal(name, input, ThreadId.make("worker")),
          "does not orchestrate a factory",
        );
      }
      yield* user({ type: "factory.cancel" });
      const ended: Pick<Factory, "status"> = yield* call("factory_read");
      assert.strictEqual(ended.status, "cancelled");
      yield* refusal("factory_plan", { title: "Again" });
    }).pipe(Effect.provide(layerTest)),
  );
});
