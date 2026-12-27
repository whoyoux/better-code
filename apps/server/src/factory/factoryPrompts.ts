import {
  type Factory,
  type FactoryAttempt,
  FactoryFindingInput,
  type FactorySnapshot,
  type FactoryStage,
  type FactoryTask,
  type FactoryWorkspace,
  PositiveInt,
} from "@better-code/contracts";
import * as Schema from "effect/Schema";

import type * as WorkflowAgents from "../workflows/WorkflowAgents.ts";

/** What an agent of the factory hands back, and the JSON Schema it is asked for. */
const result = <A, I>(schema: Schema.Codec<A, I>) => {
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema);
  return {
    decode: Schema.decodeUnknownOption(schema),
    outputSchema: {
      ...json,
      ...(Object.keys(definitions).length === 0 ? {} : { $defs: definitions }),
    } as NonNullable<
      Parameters<WorkflowAgents.WorkflowAgents["Service"]["start"]>[0]["outputSchema"]
    >,
  };
};

export const workerResult = result(
  Schema.Struct({
    status: Schema.Literals(["done", "needs_help"]),
    summary: Schema.String,
  }),
);
export const testerResult = result(
  Schema.Struct({ passed: Schema.Boolean, summary: Schema.String }),
);
export const reviewerResult = result(
  Schema.Struct({
    summary: Schema.String,
    findings: Schema.Array(FactoryFindingInput),
    fixedFindings: Schema.Array(PositiveInt),
  }),
);

export const missingResult =
  "Your turn ended without an accepted result. Do not redo the work: call `better_submit_output` now with the result of what you did.";

const lines = (...parts: ReadonlyArray<string | null | false>) =>
  parts.filter((part) => part !== null && part !== false && part !== "").join("\n\n");

const brief = (snapshot: FactorySnapshot, task: FactoryTask) =>
  lines(
    `Goal of the whole project: ${snapshot.factory.goal}`,
    `Your task is #${task.number}: ${task.title}`,
    task.description,
    `Acceptance criteria:\n${task.acceptanceCriteria.map((item) => `- ${item}`).join("\n")}`,
  );

const openFindings = (
  snapshot: FactorySnapshot,
  about: { readonly stageNumber: number; readonly taskNumber: number | null },
) =>
  snapshot.findings
    .filter(
      (finding) =>
        finding.status === "open" &&
        finding.stageNumber === about.stageNumber &&
        finding.taskNumber === about.taskNumber,
    )
    .map(
      (finding) =>
        `- Finding ${finding.number} (${finding.severity}), ${finding.file}${finding.line === null ? "" : `:${finding.line}`}: ${finding.text}`,
    )
    .join("\n");

const whatChanged = (snapshot: FactorySnapshot, task: FactoryTask, attempt: FactoryAttempt) => {
  const asked = attempt.instructions;
  if (asked === null) return null;
  // An attempt stopped halfway passes on what it was asked, so the reason can be further back.
  const reason = snapshot.attempts.findLast(
    ({ taskNumber, note }) => taskNumber === task.number && note !== null && asked.startsWith(note),
  );
  switch (reason?.outcome) {
    case "test_failed":
      return `The last attempt did not pass its test:\n\n${asked}`;
    case "review_rejected":
      return lines(
        `The review sent the last attempt back:\n\n${asked}`,
        `Fix the blocking findings with the smallest change that does it, and leave the minor ones. A new guard or mechanism brings findings of its own, so prefer to simplify or remove the code a finding is about. If you are sure one is wrong, do not change the code for it: finish with status needs_help and say why.\n${openFindings(snapshot, { stageNumber: task.stageNumber, taskNumber: task.number })}`,
      );
    case "human_rejected":
      return `The user looked at the last attempt and sent it back:\n\n${asked}`;
    case "merge_conflict":
      return `Other tasks were finished meanwhile and conflict with yours. The merge is in progress in this checkout. Resolve the conflict markers so that both changes keep working, and do not abort the merge.\n\n${asked}`;
    default:
      return asked;
  }
};

export const workerPrompt = (
  snapshot: FactorySnapshot,
  task: FactoryTask,
  attempt: FactoryAttempt,
  /** Who does this attempt: the agent of the last one, someone after it, or the first one. */
  worker: "same" | "next" | "first",
) =>
  lines(
    worker === "same" ? `Go on with task #${task.number}: ${task.title}` : brief(snapshot, task),
    worker === "next" && "Someone began this task before you. Their work is in this checkout.",
    whatChanged(snapshot, task, attempt),
    worker !== "same" &&
      "Other agents do the other tasks at the same time, so change only what this task needs. Work in this checkout. Leave committing, merging, pushing and switching branches to the factory. Your work is tested against the criteria and then reviewed by others.",
    "Submit status done with a short summary of what you changed and how you checked it. Submit needs_help with the question when you cannot go on without a decision.",
  );

/** The last attempt that got through a check, when nothing failed that check since. */
const lastChecked = (
  snapshot: FactorySnapshot,
  attempt: FactoryAttempt,
  verdict: (other: FactoryAttempt) => boolean | null,
) => {
  const last = snapshot.attempts.findLast(
    (other) =>
      other.taskNumber === attempt.taskNumber &&
      other.ordinal < attempt.ordinal &&
      other.commitSha !== null &&
      verdict(other) !== null,
  );
  return last !== undefined && verdict(last) === true ? last : null;
};

export const testerPrompt = (
  snapshot: FactorySnapshot,
  task: FactoryTask,
  attempt: FactoryAttempt,
) => {
  const passed = lastChecked(snapshot, attempt, ({ outcome, testSummary }) =>
    testSummary !== null ? true : outcome === "test_failed" ? false : null,
  );
  return lines(
    "Someone else did the task below. Check whether it works.",
    brief(snapshot, task),
    attempt.workSummary !== null && `What they say they did:\n\n${attempt.workSummary}`,
    passed === null
      ? `See the change with \`git diff ${snapshot.factory.workspace?.branch}...HEAD\`. Verify every criterion by running something: the tests that cover it, or the program itself.`
      : `An earlier version, ${passed.commitSha}, passed this test:\n\n${passed.testSummary}\n\nSee what changed since with \`git diff ${passed.commitSha} HEAD\`. Run the tests that cover those changes, and verify again only the criteria they could have broken. The others still hold.`,
    "Do not judge style, and do not fix anything, since your changes are thrown away.",
    "Submit passed true only when every criterion holds and nothing that worked before broke. In the summary, say what you ran and, for a failure, how to see it.",
  );
};

const REVIEW_RULES =
  "Look for bugs that tests miss, security problems, breaches of the project's own rules (AGENTS.md, CLAUDE.md) and architecture, needless complexity and duplication. Do not change the code. A finding is blocking only when an acceptance criterion is not met, or when someone using the project normally would run into a bug, lose data or be exposed to an attack. A case that takes unusual timing, a crafted file or a rare setup is minor, and so is everything about style and structure. A blocking finding costs a whole new attempt and test, so name in its text who runs into it and how. Report no finding you are unsure of.";

export const reviewerPrompt = (
  snapshot: FactorySnapshot,
  task: FactoryTask,
  attempt: FactoryAttempt,
) => {
  const open = openFindings(snapshot, { stageNumber: task.stageNumber, taskNumber: task.number });
  const reviewed = lastChecked(snapshot, attempt, ({ outcome }) =>
    outcome === "review_rejected" ? true : null,
  );
  return lines(
    "Someone else did the task below and it passed its test. Review the code.",
    brief(snapshot, task),
    attempt.workSummary !== null && `What they say they did:\n\n${attempt.workSummary}`,
    reviewed === null
      ? `Review only the change: \`git diff ${snapshot.factory.workspace?.branch}...HEAD\`.`
      : `The whole change was reviewed at ${reviewed.commitSha}, so do not review it again. Check whether the open findings are fixed, and review only what changed since: \`git diff ${reviewed.commitSha} HEAD\`. Work of other tasks can be merged in there, which is not yours to review.`,
    REVIEW_RULES,
    open !== "" &&
      `Earlier reviews left these findings open. Put the numbers of those that are fixed in fixedFindings, and do not report the others again:\n${open}`,
  );
};

const stageBrief = (snapshot: FactorySnapshot, stage: FactoryStage) => {
  const later = snapshot.stages.filter(({ number }) => number > stage.number);
  return lines(
    `Goal of the whole project: ${snapshot.factory.goal}`,
    `Stage ${stage.number}: ${stage.title}`,
    stage.goal,
    `Its tasks:\n${snapshot.tasks
      .filter((task) => task.stageNumber === stage.number && !task.cancelled)
      .map((task) => `- #${task.number} ${task.title}: ${task.acceptanceCriteria.join("; ")}`)
      .join("\n")}`,
    later.length > 0 &&
      `Judge this stage alone. Later stages, not started yet, do the rest of the project, so what they are for is not missing here:\n${later
        .map(
          ({ goal, number, title }) =>
            `- Stage ${number}: ${title}${goal === "" ? "" : `. ${goal}`}`,
        )
        .join("\n")}`,
  );
};

const stageDiff = (stage: FactoryStage, workspace: FactoryWorkspace) =>
  `git diff ${stage.baseCommit ?? workspace.baseCommit} HEAD`;

export const stageTesterPrompt = (
  snapshot: FactorySnapshot,
  stage: FactoryStage,
  workspace: FactoryWorkspace,
) =>
  lines(
    "Every task of the stage below was done and tested on its own. Check whether they work together.",
    stageBrief(snapshot, stage),
    `See the change with \`${stageDiff(stage, workspace)}\`. Run the project's checks that cover it and go through what the stage delivers. Do not fix anything, since your changes are thrown away.`,
    "Submit passed true only when the stage reaches its goal and nothing that worked before broke. In the summary, say what you ran and, for a failure, how to see it.",
  );

export const stageReviewerPrompt = (
  snapshot: FactorySnapshot,
  stage: FactoryStage,
  workspace: FactoryWorkspace,
) => {
  const open = openFindings(snapshot, { stageNumber: stage.number, taskNumber: null });
  return lines(
    "Every task of the stage below was done and tested. Review the stage's code as a whole.",
    stageBrief(snapshot, stage),
    `Review only the change: \`${stageDiff(stage, workspace)}\`.`,
    REVIEW_RULES,
    open !== "" &&
      `Earlier reviews left these findings open. Put the numbers of those that are fixed in fixedFindings, and do not report the others again:\n${open}`,
  );
};

/** For the turn in which a chat becomes a factory, which `orchestratorNote` came too late for. */
export const factoryCreatedNote = (factory: Pick<Factory, "title" | "status">) =>
  lines(
    orchestratorNote(factory),
    "Now save the plan: turn what you and the user already agreed on into stages and tasks, and ask only about what is still open. Agents cannot see this chat, so put what they need from it in the task descriptions.",
    "Agents start from the last commit of this checkout. If work they need is not committed yet, tell the user to commit it before pressing Run.",
  );

/** Follows every message to the orchestrator, so it holds after its context was compacted. */
export const orchestratorNote = ({ title, status }: Pick<Factory, "title" | "status">) =>
  lines(
    `[Better Code AI Factory: this thread orchestrates the factory "${title}", now ${status}.]`,
    "You plan and decide. The factory's own agents write, test and review the code, so do not change project files, and start no subagents or threads for its work. Before you plan, change or report anything, call `factory_read`: the board moves and the user edits it between your turns. If the factory tools are not listed, find them with `tool_search`.",
    status === "planning"
      ? "The plan is still a draft and nothing runs. Read the code, ask the user what would change the plan, and save it with `factory_plan`. Then say in a few sentences what you planned and what the user should decide. Only the user starts it, on the board."
      : "End your turn when nothing needs a decision. You are woken when something does, so do not wait or poll.",
  );
