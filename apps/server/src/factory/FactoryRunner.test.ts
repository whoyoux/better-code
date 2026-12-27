import {
  type FactoryId,
  type FactoryPlanInput,
  type FactorySettingsPatch,
  type FactorySnapshot,
  type FactoryThreadUsage,
  type ModelSelection,
  type OrchestrationV2FactoryOrigin,
  type OrchestrationV2ServerCommand,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@better-code/contracts";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as ServerConfig from "../config.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import Migration0135 from "../persistence/Migrations/135_Factories.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkflowAgents from "../workflows/WorkflowAgents.ts";
import * as FactoryCheckouts from "./FactoryCheckouts.ts";
import * as FactoryRunner from "./FactoryRunner.ts";
import * as FactoryService from "./FactoryService.ts";
import * as FactoryStore from "./FactoryStore.ts";
import * as FactoryUsage from "./FactoryUsage.ts";

type StartInput = Parameters<WorkflowAgents.WorkflowAgents["Service"]["start"]>[0];
type Role = OrchestrationV2FactoryOrigin["role"];
interface Turn extends StartInput {
  readonly threadId: string;
  readonly cwd: string;
  /** Ends the turn as the agent would. */
  readonly submit: (output: Schema.Json) => Effect.Effect<void>;
  readonly end: (ending: WorkflowAgents.AgentResult["ending"]) => Effect.Effect<void>;
}

/** Plays the provider threads: every turn that starts is handed to the test, which ends it. */
class Stage extends Context.Service<
  Stage,
  {
    readonly root: string;
    readonly turns: Queue.Queue<Turn>;
    readonly interrupted: Queue.Queue<string>;
    readonly wakes: Queue.Queue<
      Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>
    >;
    /** Says what the factory cost so far. */
    readonly spend: (factoryId: FactoryId, usd: number) => Effect.Effect<void>;
    readonly git: (cwd: string, ...args: ReadonlyArray<string>) => Effect.Effect<string>;
    readonly write: (cwd: string, file: string, text: string) => Effect.Effect<void>;
  }
>()("better-code/factory/FactoryRunner.test/Stage") {}

const projectId = ProjectId.make("project");
const model = (name: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make("kilo"),
  model: name,
});
const task = (
  number: number,
  options: Partial<FactoryPlanInput["stages"][number]["tasks"][number]> = {},
) => ({
  number,
  title: `Task ${number}`,
  description: "",
  acceptanceCriteria: ["It works"],
  dependsOn: [],
  difficulty: "medium" as const,
  needsHumanReview: false,
  orchestratorPick: null,
  ...options,
});

const layerGit = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "better-factory-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const layerStage = Layer.effectContext(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const driver = yield* GitVcsDriver.GitVcsDriver;
    const root = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
    const git = (cwd: string, ...args: ReadonlyArray<string>) =>
      driver.execute({ operation: "test.git", cwd, args }).pipe(
        Effect.map((result) => result.stdout.trim()),
        Effect.orDie,
      );
    const write = (cwd: string, file: string, text: string) =>
      fileSystem.writeFileString(`${cwd}/${file}`, text).pipe(Effect.orDie);
    yield* git(root, "init", "--initial-branch=main");
    yield* git(root, "config", "user.email", "test@example.com");
    yield* git(root, "config", "user.name", "Test");
    yield* write(root, "shared.txt", "base\n");
    yield* git(root, "add", "-A");
    yield* git(root, "commit", "-m", "base");

    const turns = yield* Queue.unbounded<Turn>();
    const interrupted = yield* Queue.unbounded<string>();
    const wakes =
      yield* Queue.unbounded<Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>>();
    const started = new Map<string, Queue.Queue<WorkflowAgents.AgentResult>>();
    const checkouts = new Map<string, { readonly cwd: string; readonly branch: string }>();

    const agents = WorkflowAgents.WorkflowAgents.of({
      start: Effect.fnUntraced(function* (input) {
        const threadId = input.thread ?? input.key;
        const turn = { threadId, turnId: input.key };
        if (started.has(input.key)) return turn;
        const ends = yield* Queue.unbounded<WorkflowAgents.AgentResult>();
        started.set(input.key, ends);
        const workspace = input.launch?.workspace;
        if (workspace?.type === "existing_worktree") {
          checkouts.set(threadId, {
            cwd: workspace.worktreePath,
            branch: workspace.branch ?? "",
          });
        } else if (workspace?.type === "worktree") {
          const { worktree } = yield* driver
            .createWorktree({
              cwd: root,
              refName: workspace.baseRef,
              newRefName: workspace.branch,
              path: null,
            })
            .pipe(Effect.orDie);
          checkouts.set(threadId, { cwd: worktree.path, branch: workspace.branch ?? "" });
        }
        const end = (result: Partial<WorkflowAgents.AgentResult>) =>
          Queue.offer(ends, { ending: "completed", detail: "", reply: "", ...result }).pipe(
            Effect.asVoid,
          );
        yield* Queue.offer(turns, {
          ...input,
          threadId,
          cwd: checkouts.get(threadId)!.cwd,
          submit: (output) => end({ output }),
          end: (ending) => end({ ending }),
        });
        return turn;
      }),
      result: (turn) => Queue.take(started.get(turn.turnId)!),
      interrupt: ({ threadId }) =>
        Queue.offer(interrupted, threadId).pipe(Effect.as("stopped" as const)),
    });
    const threads = Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) => {
        const checkout = checkouts.get(threadId);
        // Only these two fields are read.
        return Effect.succeed(
          checkout === undefined
            ? null
            : ({ worktreePath: checkout.cwd, branch: checkout.branch } as never),
        );
      },
      dispatch: (command) =>
        (command.type === "message.dispatch" ? Queue.offer(wakes, command) : Effect.void).pipe(
          Effect.as({ sequence: 1, storedEvents: [] }),
        ),
    });
    const projects = Layer.mock(ProjectService.ProjectService)({
      getById: () => Effect.succeedSome({ workspaceRoot: root } as never),
    });
    let spent: ReadonlyArray<FactoryThreadUsage> = [];
    const costs = yield* PubSub.unbounded<FactoryId>();
    const spend = Effect.fnUntraced(function* (factoryId: FactoryId, usd: number) {
      const row = { amount: usd, currency: "USD", costSource: "providerReported" };
      // Only the amounts are read.
      spent = [{ gap: null, rows: [row] } as unknown as FactoryThreadUsage];
      yield* PubSub.publish(costs, factoryId);
    });
    return Context.mergeAll(
      Stage.context({ root, turns, interrupted, wakes, spend, git, write }),
      FactoryUsage.FactoryUsage.context(
        FactoryUsage.FactoryUsage.of({
          changes: costs,
          get: () => Effect.sync(() => spent),
          collect: () => Effect.void,
          unpriced: () => Effect.succeed([]),
          start: Effect.void,
        }),
      ),
      WorkflowAgents.WorkflowAgents.context(agents),
      yield* Layer.build(Layer.merge(threads, projects)),
    );
  }),
);

const layerTest = FactoryCheckouts.layer.pipe(
  Layer.provideMerge(
    FactoryService.layer.pipe(
      Layer.provideMerge(FactoryStore.layer),
      Layer.provide(Layer.effectDiscard(Migration0135)),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    ),
  ),
  Layer.provideMerge(layerStage),
  Layer.provideMerge(ServerSettings.layerTest({ factoryEnabled: true })),
  Layer.provideMerge(layerGit),
);

/** Starts the plan and a runner that lives until `stopServer`. */
const run = Effect.fnUntraced(function* (
  stages: ReadonlyArray<ReadonlyArray<ReturnType<typeof task>>>,
  patch: FactorySettingsPatch = {},
) {
  const service = yield* FactoryService.FactoryService;
  const stage = yield* Stage;
  const { factory } = yield* service.create({
    projectId,
    orchestratorThreadId: ThreadId.make("orchestrator"),
    title: "Eksport faktur",
    goal: "Export invoices",
  });
  const id: FactoryId = factory.id;
  const changes = yield* PubSub.subscribe(service.changes);
  const startServer = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const context = yield* Layer.build(FactoryRunner.layer).pipe(Scope.provide(scope));
    yield* Context.get(context, FactoryRunner.FactoryRunner).start.pipe(Scope.provide(scope));
    return scope;
  });
  const until = Effect.fnUntraced(function* (holds: (snapshot: FactorySnapshot) => boolean) {
    let snapshot = yield* service.get(id);
    while (!holds(snapshot)) {
      yield* PubSub.take(changes);
      snapshot = yield* service.get(id);
    }
    return snapshot;
  });
  /** The next turn, which must be the given agent's. */
  const turn = Effect.fnUntraced(function* (role: Role, taskNumber: number | null) {
    const next = yield* Queue.take(stage.turns);
    assert.deepEqual("factoryId" in next.origin && [next.origin.role, next.origin.taskNumber], [
      role,
      taskNumber,
    ]);
    return next;
  });
  /** The first turns of tasks 1 and 2, which start side by side. */
  const bothWorkers = Effect.gen(function* () {
    const turns = [yield* Queue.take(stage.turns), yield* Queue.take(stage.turns)];
    const of = (taskNumber: number) =>
      turns.find(({ origin }) => "factoryId" in origin && origin.taskNumber === taskNumber)!;
    return [of(1), of(2)] as const;
  });
  const pass = Effect.fnUntraced(function* (role: Role, taskNumber: number | null) {
    const next = yield* turn(role, taskNumber);
    yield* next.submit(
      role === "tester"
        ? { passed: true, summary: "ok" }
        : { summary: "ok", findings: [], fixedFindings: [] },
    );
  });
  yield* service.command(id, "user", {
    type: "plan.save",
    plan: {
      stages: stages.map((tasks, index) => ({ title: `Stage ${index + 1}`, goal: "", tasks })),
    },
  });
  yield* service.command(id, "user", {
    type: "settings.update",
    patch: {
      modelRules: {
        medium: model("middle"),
        hard: model("large"),
        tester: model("tester"),
        reviewer: model("reviewer"),
      },
      ...patch,
    },
  });
  yield* service.command(id, "user", { type: "factory.start" });
  const server = yield* startServer;
  return { ...stage, id, service, server, startServer, until, turn, bothWorkers, pass };
});

const done = { status: "done", summary: "Did it" };
const test = <E>(
  name: string,
  body: () => Effect.Effect<void, E, Layer.Success<typeof layerTest> | Scope.Scope>,
) => it.effect(name, () => body().pipe(Effect.scoped, Effect.provide(layerTest)));

describe("FactoryRunner", () => {
  test("takes a task through test and review into the factory branch", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)]]);

      const worker = yield* f.turn("worker", 1);
      assert.equal(worker.model?.model, "middle");
      yield* f.write(worker.cwd, "feature.txt", "feature\n");
      yield* worker.submit(done);

      const tester = yield* f.turn("tester", 1);
      assert.equal(tester.cwd, worker.cwd);
      assert.include(tester.prompt, "Did it");
      yield* f.write(tester.cwd, "feature.txt", "changed by the tester\n");
      yield* f.write(tester.cwd, "litter.txt", "litter");
      yield* tester.submit({ passed: true, summary: "ok" });

      const reviewer = yield* f.turn("reviewer", 1);
      assert.equal(yield* f.git(reviewer.cwd, "status", "--porcelain"), "");
      assert.equal(yield* f.git(reviewer.cwd, "show", "HEAD:feature.txt"), "feature");
      yield* reviewer.submit({ summary: "ok", findings: [], fixedFindings: [] });

      const stageTester = yield* f.turn("tester", null);
      assert.equal(yield* f.git(stageTester.cwd, "show", "HEAD:feature.txt"), "feature");
      yield* stageTester.submit({ passed: true, summary: "ok" });

      const { factory } = yield* f.until(({ factory }) => factory.status === "completed");
      assert.match(factory.workspace!.branch, /^factory\/eksport-faktur-/);
      assert.equal(
        yield* f.git(f.root, "rev-parse", factory.workspace!.branch),
        factory.workspace!.headCommit,
      );
      // The user's own checkout is not touched.
      assert.equal(yield* f.git(f.root, "log", "--format=%s", "main"), "base");
      const wake = yield* Queue.take(f.wakes);
      assert.equal(wake.notification?.summary, "The factory finished its plan");
      // The engine refuses a notification that says anything else.
      assert.deepEqual(
        [wake.createdBy, wake.creationSource, wake.dispatchMode?.type],
        ["agent", "server", "queue_after_active"],
      );
    }));

  test("sends a failed test and a blocking finding back to the same agent", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)]]);
      const first = yield* f.turn("worker", 1);
      yield* first.submit(done);
      yield* (yield* f.turn("tester", 1)).submit({
        passed: false,
        summary: "Crashes on empty input",
      });

      const second = yield* f.turn("worker", 1);
      assert.equal(second.thread, first.threadId);
      assert.include(second.prompt, "Crashes on empty input");
      yield* second.submit(done);
      yield* f.pass("tester", 1);
      yield* (yield* f.turn("reviewer", 1)).submit({
        summary: "One bug",
        findings: [{ file: "a.ts", line: 3, text: "Leaks a handle", severity: "blocking" }],
        fixedFindings: [],
      });

      // The second failure moves the task to the model for harder ones, in the same checkout.
      const third = yield* f.turn("worker", 1);
      assert.isUndefined(third.thread);
      assert.equal(third.model?.model, "large");
      assert.equal(third.cwd, first.cwd);
      assert.include(third.prompt, "a.ts:3: Leaks a handle");

      // The checks after a review look only at what changed since.
      const reviewed = yield* f.git(third.cwd, "rev-parse", "HEAD");
      yield* f.write(third.cwd, "fix.txt", "fix\n");
      yield* third.submit(done);
      const retest = yield* f.turn("tester", 1);
      assert.include(retest.prompt, `git diff ${reviewed} HEAD`);
      assert.equal(yield* f.git(retest.cwd, "diff", "--name-only", reviewed, "HEAD"), "fix.txt");
      yield* retest.submit({ passed: true, summary: "ok" });
      assert.include((yield* f.turn("reviewer", 1)).prompt, `git diff ${reviewed} HEAD`);
    }));

  test("asks a silent tester once more, then asks the orchestrator what to do", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)]]);
      yield* (yield* f.turn("worker", 1)).submit(done);
      const tester = yield* f.turn("tester", 1);
      yield* tester.end("completed");
      const again = yield* f.turn("tester", 1);
      assert.equal(again.thread, tester.threadId);
      yield* again.end("completed");

      const { tasks } = yield* f.until(({ tasks }) => tasks[0]!.attention !== null);
      assert.equal(tasks[0]?.attention?.kind, "run_failed");
      assert.include((yield* Queue.take(f.wakes)).text, "ended its turn without a result");
    }));

  test("gives a conflict back to the worker with the merge in progress", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2)]], { reviewMode: "off" });
      const [one, two] = yield* f.bothWorkers;
      yield* f.write(one.cwd, "shared.txt", "one\n");
      yield* f.write(two.cwd, "shared.txt", "two\n");
      yield* one.submit(done);
      yield* f.pass("tester", 1);
      yield* f.until(({ tasks }) => tasks[0]!.column === "done");

      yield* two.submit(done);
      const resolve = yield* f.turn("worker", 2);
      assert.equal(resolve.thread, two.threadId);
      assert.include(resolve.prompt, "shared.txt");
      assert.equal(yield* f.git(two.cwd, "diff", "--name-only", "--diff-filter=U"), "shared.txt");
      yield* f.write(two.cwd, "shared.txt", "one and two\n");
      yield* resolve.submit(done);
      yield* f.pass("tester", 2);
      const { factory } = yield* f.until(({ tasks }) => tasks[1]!.column === "done");
      assert.equal(
        yield* f.git(f.root, "show", `${factory.workspace!.branch}:shared.txt`),
        "one and two",
      );
    }));

  test("hands a conflict that came up while landing to the worker", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2, { needsHumanReview: true })]], { reviewMode: "off" });
      const [one, two] = yield* f.bothWorkers;
      yield* f.write(one.cwd, "shared.txt", "one\n");
      yield* f.write(two.cwd, "shared.txt", "two\n");
      yield* two.submit(done);
      yield* f.pass("tester", 2);
      yield* f.until(({ tasks }) => tasks[1]!.attention?.kind === "human_review");
      yield* one.submit(done);
      yield* f.pass("tester", 1);
      yield* f.until(({ tasks }) => tasks[0]!.column === "done");

      yield* f.service.command(f.id, "user", { type: "task.accept", taskNumber: 2 });
      const resolve = yield* f.turn("worker", 2);
      assert.equal(
        yield* f.git(resolve.cwd, "diff", "--name-only", "--diff-filter=U"),
        "shared.txt",
      );
    }));

  test("finds its agents again after a restart and starts none twice", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2, { dependsOn: [1] })]], { reviewMode: "off" });
      const worker = yield* f.turn("worker", 1);
      yield* f.until(({ attempts }) => attempts[0]?.workerThreadId != null);
      yield* Scope.close(f.server, yield* Effect.exit(Effect.void));
      yield* worker.submit(done);

      yield* f.startServer;
      yield* f.pass("tester", 1);
      yield* f.turn("worker", 2);
      assert.equal(yield* Queue.size(f.turns), 0);
      assert.equal(yield* Queue.size(f.interrupted), 0);
    }));

  test("lets running agents finish on pause and stops them when asked", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)]], { reviewMode: "off" });
      const worker = yield* f.turn("worker", 1);
      yield* f.service.command(f.id, "user", { type: "factory.pause" });
      yield* worker.submit(done);
      yield* f.until(({ attempts }) => attempts[0]?.phase === "testing");
      assert.equal(yield* Queue.size(f.turns), 0);

      yield* f.service.command(f.id, "user", { type: "factory.resume" });
      const tester = yield* f.turn("tester", 1);
      yield* f.service.command(f.id, "user", { type: "factory.pause", stopRunning: true });
      assert.equal(yield* Queue.take(f.interrupted), tester.threadId);

      yield* f.service.command(f.id, "user", { type: "factory.resume" });
      const again = yield* f.turn("worker", 1);
      assert.equal(again.thread, worker.threadId);
    }));

  test("stops the agents of a stopped task and of a cancelled factory", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2)]]);
      const [one, two] = yield* f.bothWorkers;
      yield* f.service.command(f.id, "user", { type: "task.stop", taskNumber: 1 });
      assert.equal(yield* Queue.take(f.interrupted), one.threadId);
      yield* f.service.command(f.id, "user", { type: "factory.cancel" });
      assert.equal(yield* Queue.take(f.interrupted), two.threadId);
    }));

  test("tells the check of a stage what later stages are for", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)], [task(2)]], {
        reviewMode: "off",
        autonomy: "run_to_end",
      });
      yield* (yield* f.turn("worker", 1)).submit(done);
      yield* f.pass("tester", 1);
      const first = yield* f.turn("tester", null);
      assert.include(first.prompt, "Judge this stage alone");
      assert.include(first.prompt, "- Stage 2: Stage 2");
      yield* first.submit({ passed: true, summary: "ok" });
      yield* (yield* f.turn("worker", 2)).submit(done);
      yield* f.pass("tester", 2);
      assert.notInclude((yield* f.turn("tester", null)).prompt, "Judge this stage alone");
    }));

  test("reviews a whole stage once and keeps to the number of parallel tasks", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2)]], { reviewMode: "per_stage", maxParallelTasks: 1 });
      const one = yield* f.turn("worker", 1);
      assert.equal(yield* Queue.size(f.turns), 0);
      yield* one.submit(done);
      yield* f.pass("tester", 1);
      yield* (yield* f.turn("worker", 2)).submit(done);
      yield* f.pass("tester", 2);
      yield* f.pass("tester", null);
      yield* (yield* f.turn("reviewer", null)).submit({
        summary: "Duplicated code",
        findings: [{ file: "a.ts", line: null, text: "Twice the same", severity: "blocking" }],
        fixedFindings: [],
      });
      const { stages } = yield* f.until(({ stages }) => stages[0]!.problem !== null);
      assert.equal(stages[0]?.problem, "Duplicated code");
      assert.include((yield* Queue.take(f.wakes)).text, "Duplicated code");
    }));

  test("starts nothing new at the cost limit, but finishes the task in hand", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1), task(2, { dependsOn: [1] })]], { costLimitUsd: 5 });
      const worker = yield* f.turn("worker", 1);
      yield* f.spend(f.id, 5);
      yield* f.until(({ factory }) => factory.costLimitReached);

      yield* worker.submit(done);
      yield* f.pass("tester", 1);
      yield* f.pass("reviewer", 1);
      yield* f.until(({ tasks }) => tasks[0]!.column === "done");

      // A limit that is still too low changes nothing.
      const raise = (costLimitUsd: number | null) =>
        f.service.command(f.id, "user", { type: "settings.update", patch: { costLimitUsd } });
      yield* raise(4);
      yield* raise(20);
      yield* f.turn("worker", 2);
      const { factory } = yield* f.service.get(f.id);
      assert.isFalse(factory.costLimitReached);
      const events = yield* f.service.events(f.id);
      assert.lengthOf(
        events.filter(({ kind }) => kind === "cost_limit_reached"),
        1,
      );
      assert.equal(yield* Queue.size(f.turns), 0);
    }));

  test("redoes a failed task only after the limit is raised", () =>
    Effect.gen(function* () {
      const f = yield* run([[task(1)]], { costLimitUsd: 5 });
      yield* (yield* f.turn("worker", 1)).submit(done);
      const tester = yield* f.turn("tester", 1);
      yield* f.spend(f.id, 6);
      yield* f.until(({ factory }) => factory.costLimitReached);
      yield* tester.submit({ passed: false, summary: "Broken" });
      yield* f.until(({ attempts }) => attempts.length === 2);
      assert.equal(yield* Queue.size(f.turns), 0);
      yield* f.service.command(f.id, "user", {
        type: "settings.update",
        patch: { costLimitUsd: null },
      });
      assert.include((yield* f.turn("worker", 1)).prompt, "Broken");
    }));

  test("merges the result into the branch it started from, or leaves the checkout alone", () =>
    Effect.gen(function* () {
      const checkouts = yield* FactoryCheckouts.FactoryCheckouts;
      const f = yield* run([[task(1)]], { reviewMode: "off" });
      const worker = yield* f.turn("worker", 1);
      yield* f.write(worker.cwd, "shared.txt", "factory\n");
      yield* worker.submit(done);
      yield* f.pass("tester", 1);
      yield* f.pass("tester", null);
      const { factory } = yield* f.until(({ factory }) => factory.status === "completed");
      const merge = checkouts.deliver(factory, null);
      const refusal = Effect.map(Effect.flip(merge), ({ problem, files }) => [problem, ...files]);
      const commit = (branch: string, text: string) =>
        Effect.gen(function* () {
          yield* f.git(f.root, "checkout", "-B", branch, "main");
          yield* f.write(f.root, "shared.txt", text);
          yield* f.git(f.root, "commit", "-am", branch);
        });

      yield* commit("theirs", "theirs\n");
      assert.deepEqual(yield* refusal, ["other_branch"]);

      yield* f.git(f.root, "checkout", "main");
      yield* f.write(f.root, "shared.txt", "not committed\n");
      assert.deepEqual(yield* refusal, ["refused"]);
      assert.equal(yield* f.git(f.root, "diff", "--name-only"), "shared.txt");
      yield* f.git(f.root, "checkout", "shared.txt");

      // Someone else's merge, resolved but not committed, must survive.
      yield* f.git(f.root, "merge", "--no-ff", "--no-commit", "theirs");
      assert.deepEqual(yield* refusal, ["merge_in_progress"]);
      yield* f.git(f.root, "rev-parse", "--verify", "MERGE_HEAD");
      yield* f.git(f.root, "commit", "-m", "theirs");

      assert.deepEqual(yield* refusal, ["conflict", "shared.txt"]);
      assert.equal(yield* f.git(f.root, "status", "--porcelain"), "");

      yield* f.git(f.root, "reset", "--hard", factory.workspace!.baseCommit);
      assert.equal(yield* merge, f.root);
      assert.equal(yield* f.git(f.root, "show", "main:shared.txt"), "factory");
      assert.equal(
        yield* f.git(f.root, "config", `branch.${factory.workspace!.branch}.bettercode-merge-base`),
        "main",
      );
    }));

  test("pauses a factory whose project has no commit to start from", () =>
    Effect.gen(function* () {
      const { root, git } = yield* Stage;
      yield* git(root, "checkout", "--orphan", "empty");
      const f = yield* run([[task(1)]]);
      const { factory } = yield* f.until(({ factory }) => factory.status === "paused");
      assert.isNotNull(factory.problem);
    }));
});
