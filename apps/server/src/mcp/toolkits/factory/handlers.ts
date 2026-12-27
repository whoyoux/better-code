import {
  type FactoryCheckerPicks,
  type FactoryCommand,
  factoryCost,
  type FactoryId,
  type FactoryModelRules,
  type FactorySettingsPatch,
  isListedThreadLineage,
  type ModelSelection,
  OrchestratorMcpFailure,
} from "@better-code/contracts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { factoryBoard } from "../../../factory/factoryBoard.ts";
import * as FactoryCheckouts from "../../../factory/FactoryCheckouts.ts";
import { factoryCreatedNote } from "../../../factory/factoryPrompts.ts";
import * as FactoryService from "../../../factory/FactoryService.ts";
import * as FactoryUsage from "../../../factory/FactoryUsage.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolExposure from "../../McpToolExposure.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import {
  type FactoryPlanToolInput,
  FactoryToolkit,
  type FactoryToolModel,
  type FactoryToolTask,
} from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const required = <A>(value: A | undefined, name: string) =>
  value === undefined
    ? Effect.fail(invalid(`This action needs \`${name}\`.`))
    : Effect.succeed(value);

/** The factory of the calling thread. No tool takes a factory's id, so none reaches another's. */
const ownFactory = Effect.gen(function* () {
  const { thread } = yield* McpInvocationContext.McpInvocationContext;
  const factories = yield* FactoryService.FactoryService;
  const factory =
    thread === undefined ? Option.none() : yield* factories.forThread(thread.threadId);
  if (Option.isNone(factory))
    return yield* invalid(
      "This thread does not orchestrate a factory. If the user asked for one, call `factory_create` first.",
    );
  return factory.value;
});

const readBoard = Effect.fn("FactoryToolkit.readBoard")(function* (
  factoryId: FactoryId,
  asked: { readonly since?: number; readonly tasks?: ReadonlyArray<number> } | null,
) {
  const factories = yield* FactoryService.FactoryService;
  const usage = yield* FactoryUsage.FactoryUsage;
  // Read before the board, so a change in between shows up again instead of being skipped.
  const events = asked === null ? [] : yield* factories.events(factoryId);
  return factoryBoard({
    snapshot: yield* factories.get(factoryId).pipe(Effect.mapError(unavailable)),
    events,
    cost: factoryCost(yield* usage.get(factoryId)),
    asked,
  });
});

/** Applies the commands together and answers with the board as it is then. */
const decide = Effect.fn("FactoryToolkit.decide")(function* (
  factoryId: FactoryId,
  commands: Array.NonEmptyReadonlyArray<FactoryCommand>,
) {
  const factories = yield* FactoryService.FactoryService;
  yield* factories.command(factoryId, "orchestrator", ...commands).pipe(
    Effect.catchTags({
      FactoryActionError: (error) =>
        Effect.fail(
          invalid(
            error.reason === "user_only"
              ? `${error.message} Tell them what to do on the board.`
              : error.message,
          ),
        ),
      FactoryNotFoundError: () => Effect.fail(unavailable()),
      ServerSettingsError: () => Effect.fail(unavailable()),
    }),
  );
  return yield* readBoard(factoryId, null);
});

const resolveModel = Effect.fnUntraced(function* (model: FactoryToolModel) {
  const service = yield* OrchestratorMcpService.OrchestratorMcpService;
  return yield* service.resolveModel(yield* McpInvocationContext.McpInvocationContext, model);
});

const pickOf = Effect.fnUntraced(function* (
  pick: { readonly model: FactoryToolModel; readonly reason: string } | undefined,
) {
  if (pick === undefined) return null;
  return { selection: yield* resolveModel(pick.model), reason: pick.reason };
});

const taskFields = Effect.fnUntraced(function* (task: FactoryToolTask) {
  return {
    title: task.title,
    description: task.description,
    acceptanceCriteria: task.acceptanceCriteria,
    difficulty: task.difficulty,
    dependsOn: task.dependsOn ?? [],
    needsHumanReview: task.needsHumanReview ?? false,
    orchestratorPick: yield* pickOf(task.pick),
  };
});

const ROLES = ["easy", "medium", "hard", "tester", "reviewer"] as const;

const settingsPatch = Effect.fnUntraced(function* (
  input: FactoryPlanToolInput,
  current: { readonly modelRules: FactoryModelRules; readonly checkerPicks: FactoryCheckerPicks },
) {
  let modelRules: FactorySettingsPatch["modelRules"];
  if (input.userRules !== undefined) {
    const rules: { [Role in (typeof ROLES)[number]]?: ModelSelection } = { ...current.modelRules };
    for (const role of ROLES) {
      const rule = input.userRules[role];
      if (rule === null) delete rules[role];
      else if (rule !== undefined) rules[role] = yield* resolveModel(rule);
    }
    modelRules = rules;
  }
  const { testerPick, reviewerPick } = input;
  const patch: FactorySettingsPatch = {
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.profile === undefined ? {} : { modelProfile: input.profile }),
    ...(input.maxParallelTasks === undefined ? {} : { maxParallelTasks: input.maxParallelTasks }),
    ...(modelRules === undefined ? {} : { modelRules }),
    ...(testerPick === undefined && reviewerPick === undefined
      ? {}
      : {
          checkerPicks: {
            ...current.checkerPicks,
            ...(testerPick === undefined ? {} : { tester: yield* resolveModel(testerPick) }),
            ...(reviewerPick === undefined ? {} : { reviewer: yield* resolveModel(reviewerPick) }),
          },
        }),
  };
  return patch;
});

export const layer = McpToolAccess.toLayer(FactoryToolkit, {
  factory_create: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller } = yield* loadCaller();
      const factories = yield* FactoryService.FactoryService;
      const checkouts = yield* FactoryCheckouts.FactoryCheckouts;
      if (caller === undefined || !isListedThreadLineage(caller.lineage)) {
        return yield* invalid("Only a thread of the user's own can orchestrate a factory.");
      }
      if (!(yield* checkouts.hasCommit(caller.projectId, caller.worktreePath))) {
        return yield* invalid(
          "A factory needs a project that is a Git repository with at least one commit.",
        );
      }
      const { factory } = yield* factories
        .create({ ...input, projectId: caller.projectId, orchestratorThreadId: caller.id })
        .pipe(
          Effect.catchTags({
            FactoryActionError: ({ message }) => Effect.fail(invalid(message)),
            ServerSettingsError: () => Effect.fail(unavailable()),
          }),
        );
      // The factory's other tools are listed to this thread from here on.
      yield* (yield* McpToolExposure.McpToolExposure).announceListChanged();
      return {
        instructions: factoryCreatedNote(factory),
        board: yield* readBoard(factory.id, null),
      };
    }),
  ),
  factory_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      return yield* readBoard((yield* ownFactory).id, input);
    }),
  ),
  factory_plan: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const factory = yield* ownFactory;
      const commands: globalThis.Array<FactoryCommand> = [];
      const patch = yield* settingsPatch(input, factory);
      if (Object.keys(patch).length > 0) commands.push({ type: "settings.update", patch });
      if (input.stages !== undefined) {
        const stages = yield* Effect.forEach(input.stages, ({ title, goal, tasks }) =>
          Effect.forEach(tasks, (task) =>
            taskFields(task).pipe(Effect.map((fields) => ({ number: task.number, ...fields }))),
          ).pipe(Effect.map((tasks) => ({ title, goal, tasks }))),
        );
        commands.push({ type: "plan.save", plan: { stages } });
      }
      for (const stage of input.addStages ?? []) commands.push({ type: "stage.add", stage });
      for (const task of input.addTasks ?? []) {
        commands.push({
          type: "task.add",
          task: { stageNumber: task.stageNumber, ...(yield* taskFields(task)), cardModel: null },
        });
      }
      for (const { number, pick, ...fields } of input.editTasks ?? []) {
        commands.push({
          type: "task.edit",
          taskNumber: number,
          patch: {
            ...fields,
            ...(pick === undefined ? {} : { orchestratorPick: yield* pickOf(pick) }),
          },
        });
      }
      for (const taskNumber of input.removeTasks ?? []) {
        commands.push({ type: "task.remove", taskNumber });
      }
      if (!Array.isReadonlyArrayNonEmpty(commands)) {
        return yield* invalid("Pass what to change.");
      }
      return yield* decide(factory.id, commands);
    }),
  ),
  factory_task: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { id } = yield* ownFactory;
      const command = Effect.gen(function* (): Effect.fn.Return<
        FactoryCommand,
        OrchestratorMcpFailure,
        Effect.Services<ReturnType<typeof resolveModel>>
      > {
        switch (input.action) {
          case "retry":
            return {
              type: "task.retry",
              taskNumber: yield* required(input.taskNumber, "taskNumber"),
              ...(input.note === undefined ? {} : { note: input.note }),
              ...(input.model === undefined ? {} : { model: yield* resolveModel(input.model) }),
            };
          case "stop":
            return {
              type: "task.stop",
              taskNumber: yield* required(input.taskNumber, "taskNumber"),
            };
          case "dismiss_finding":
            return {
              type: "finding.dismiss",
              findingNumber: yield* required(input.findingNumber, "findingNumber"),
            };
          case "convert_finding":
            return {
              type: "finding.convert",
              findingNumber: yield* required(input.findingNumber, "findingNumber"),
              difficulty: yield* required(input.difficulty, "difficulty"),
            };
          case "recheck_stage":
            return {
              type: "stage.recheck",
              stageNumber: yield* required(input.stageNumber, "stageNumber"),
            };
          case "pause":
            return {
              type: "factory.pause",
              ...(input.stopRunning === undefined ? {} : { stopRunning: input.stopRunning }),
            };
        }
      });
      return yield* decide(id, [yield* command]);
    }),
  ),
  factory_ask: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { id } = yield* ownFactory;
      return yield* decide(id, [{ type: "question.passOn", ...input }]);
    }),
  ),
});
