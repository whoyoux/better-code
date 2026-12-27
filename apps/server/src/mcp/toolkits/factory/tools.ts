import {
  FactoryDifficulty,
  FactoryModelProfile,
  OrchestratorMcpFailure,
  OrchestratorMcpTargetOptions,
  PositiveInt,
  NonNegativeInt,
  ProviderInstanceId,
  RuntimeRequestId,
  TrimmedNonEmptyString,
} from "@better-code/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { FactoryBoard } from "../../../factory/factoryBoard.ts";
import * as FactoryCheckouts from "../../../factory/FactoryCheckouts.ts";
import * as FactoryService from "../../../factory/FactoryService.ts";
import * as FactoryUsage from "../../../factory/FactoryUsage.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolExposure from "../../McpToolExposure.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";

const shared = {
  success: FactoryBoard,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    OrchestratorMcpService.OrchestratorMcpService,
    FactoryService.FactoryService,
    FactoryUsage.FactoryUsage,
  ],
};

const Model = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(OrchestratorMcpTargetOptions),
}).annotate({
  description:
    "Ids and options, such as reasoning effort, from `orchestrator_capabilities`. An option left out keeps the model's default.",
});
export type FactoryToolModel = typeof Model.Type;

const Pick = Schema.Struct({
  model: Model,
  reason: TrimmedNonEmptyString.annotate({ description: "One short sentence for the card." }),
});
const Criteria = Schema.Array(TrimmedNonEmptyString);
const Task = Schema.Struct({
  title: TrimmedNonEmptyString,
  description: Schema.String,
  acceptanceCriteria: Criteria,
  difficulty: FactoryDifficulty,
  dependsOn: Schema.optionalKey(Schema.Array(PositiveInt)),
  needsHumanReview: Schema.optionalKey(Schema.Boolean),
  pick: Schema.optionalKey(Pick),
});
export type FactoryToolTask = typeof Task.Type;
const Stage = Schema.Struct({ title: TrimmedNonEmptyString, goal: Schema.String });
const Rule = Schema.optionalKey(Schema.NullOr(Model));

const FactoryCreateTool = Tool.make("factory_create", {
  description:
    "Make this thread the orchestrator of an AI Factory: other agents build, test and review the work of a plan on a board, and this thread plans and decides. Use it only when the user asks for a factory, also in the middle of a chat about a plan. Then save the plan with `factory_plan`. Nothing runs until the user presses Run on the board.",
  parameters: Schema.Struct({
    title: TrimmedNonEmptyString.annotate({ description: "A few words, in the user's language." }),
    goal: TrimmedNonEmptyString.annotate({
      description:
        "What to build, with the decisions and limits agreed on in this chat that hold for every task. Each agent sees it.",
    }),
  }),
  success: Schema.Struct({ instructions: Schema.String, board: FactoryBoard }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    ...shared.dependencies,
    FactoryCheckouts.FactoryCheckouts,
    McpToolExposure.McpToolExposure,
  ],
})
  .annotate(Tool.Title, "Create a factory")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessFactoryAvailable);

// Claude Code cuts a tool description at 2 KB, which a test checks for these tools.
const FactoryReadTool = Tool.make("factory_read", {
  description:
    "The board of the factory this thread orchestrates: stages, tasks, their models, what needs attention, open review findings, cost, and in `userChanges` what the user changed. Pass the `cursor` of your last read as `since` to get only later changes. `tasks` adds the description and attempts of those tasks, with the threads of their agents, which `better_thread_read` opens. Attention with audience `orchestrator` is yours to settle; with audience `user` only the user can, on the board. `cannotStart` says what the plan still lacks. An `atLeast` cost is incomplete, an `approximate` one is worked out from list prices. At `limitReached` no new task starts until the user raises the limit on the board.",
  parameters: Schema.Struct({
    since: Schema.optionalKey(NonNegativeInt),
    tasks: Schema.optionalKey(Schema.Array(PositiveInt)),
  }),
  ...shared,
})
  .annotate(Tool.Title, "Read the factory")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutFactory)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const FactoryPlanTool = Tool.make("factory_plan", {
  description: `Change this factory's plan. All changes of a call apply, or none. While planning, \`stages\` replaces the whole draft; keep a task's number to keep the model the user chose on its card. After that use the add, edit and remove fields; only tasks in To do can be edited.

Plan: one stage, unless something must be finished and checked before the rest can begin. A task is one result that one agent can finish and another can check. Tasks run in parallel in separate checkouts: split them by files, and set dependsOn when one needs another's result or both change the same files. Its agent sees only the goal and its own task, so the description names the files, decisions and limits you found. Acceptance criteria are what the tester verifies by running something: concrete and observable. Set needsHumanReview where only a person can judge, such as looks.

Difficulty: easy is mechanical or copies a known pattern, medium is a usual feature or fix, hard needs design or has an unclear cause.

Models: \`userRules\` holds the user's own choices. Change it only when the user names a model for a kind of work, and only for the kinds they named; null removes a rule. A rule beats your pick. For the rest you choose by \`profile\` (economical: the cheapest that can do it; best: the strongest), with \`pick\` on a task and \`testerPick\` and \`reviewerPick\`, preferably not the model that writes the code. If a model is unavailable, tell the user instead of replacing it.`,
  parameters: Schema.Struct({
    title: Schema.optionalKey(TrimmedNonEmptyString),
    stages: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          ...Stage.fields,
          tasks: Schema.Array(Schema.Struct({ number: PositiveInt, ...Task.fields })),
        }),
      ),
    ),
    addStages: Schema.optionalKey(Schema.Array(Stage)),
    addTasks: Schema.optionalKey(
      Schema.Array(Schema.Struct({ stageNumber: PositiveInt, ...Task.fields })),
    ),
    editTasks: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          number: PositiveInt,
          title: Schema.optionalKey(TrimmedNonEmptyString),
          description: Schema.optionalKey(Schema.String),
          acceptanceCriteria: Schema.optionalKey(Criteria),
          difficulty: Schema.optionalKey(FactoryDifficulty),
          dependsOn: Task.fields.dependsOn,
          needsHumanReview: Task.fields.needsHumanReview,
          pick: Task.fields.pick,
          stageNumber: Schema.optionalKey(PositiveInt),
          position: Schema.optionalKey(
            NonNegativeInt.annotate({ description: "Place in the stage, from 0." }),
          ),
        }),
      ),
    ),
    removeTasks: Schema.optionalKey(Schema.Array(PositiveInt)),
    maxParallelTasks: Schema.optionalKey(PositiveInt),
    profile: Schema.optionalKey(FactoryModelProfile),
    userRules: Schema.optionalKey(
      Schema.Struct({ easy: Rule, medium: Rule, hard: Rule, tester: Rule, reviewer: Rule }),
    ),
    testerPick: Schema.optionalKey(Model),
    reviewerPick: Schema.optionalKey(Model),
  }),
  ...shared,
})
  .annotate(Tool.Title, "Change the factory plan")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutFactory)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

export type FactoryPlanToolInput = typeof FactoryPlanTool.parametersSchema.Type;

const FactoryTaskTool = Tool.make("factory_task", {
  description:
    "Settle what needs a decision in this factory. retry: send a task back to work, with `note` telling its agent what to do differently and, if needed, another `model`; a retry that changes nothing fails the same way. stop: end a task's agent and keep its work. dismiss_finding: a review finding is wrong or not worth it; a task out of attempts goes on by itself once none of its blocking findings is open, but when its worker objected to one, retry the task afterwards. convert_finding: make a finding a task of its own, with `difficulty`. recheck_stage: check a stage again whose check failed for a reason outside the code; otherwise add tasks that fix it with `factory_plan`. pause: start nothing new until the user resumes; `stopRunning` also stops working agents. Stop or pause only when the user asks or going on would do harm. Only the user can start or resume the factory, approve a stage, accept a task, or raise the cost limit, all on the board.",
  parameters: Schema.Struct({
    action: Schema.Literals([
      "retry",
      "stop",
      "dismiss_finding",
      "convert_finding",
      "recheck_stage",
      "pause",
    ]),
    taskNumber: Schema.optionalKey(PositiveInt),
    findingNumber: Schema.optionalKey(PositiveInt),
    stageNumber: Schema.optionalKey(PositiveInt),
    note: Schema.optionalKey(TrimmedNonEmptyString),
    model: Schema.optionalKey(Model),
    difficulty: Schema.optionalKey(FactoryDifficulty),
    stopRunning: Schema.optionalKey(Schema.Boolean),
  }),
  ...shared,
})
  .annotate(Tool.Title, "Decide about factory work")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutFactory)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

const FactoryAskTool = Tool.make("factory_ask", {
  description:
    "Pass on to the user a question that an agent of this factory asked, when the plan and what the user said do not answer it. The board shows it with `proposal`, the answer you suggest and why, in the user's language. The user answers on the board, or in this chat; then you answer the agent with `better_pending_request`. A question you can answer yourself goes straight to `better_pending_request`. Your own questions go in your reply.",
  parameters: Schema.Struct({
    requestId: RuntimeRequestId,
    proposal: TrimmedNonEmptyString,
  }),
  ...shared,
})
  .annotate(Tool.Title, "Ask the user for an agent")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutFactory)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true });

export const FactoryToolkit = Toolkit.make(
  FactoryCreateTool,
  FactoryReadTool,
  FactoryPlanTool,
  FactoryTaskTool,
  FactoryAskTool,
);
