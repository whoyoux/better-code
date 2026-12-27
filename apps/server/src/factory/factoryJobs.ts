import type {
  FactoryAttempt,
  FactoryId,
  FactorySnapshot,
  FactoryStage,
  FactoryTask,
} from "@better-code/contracts";

/** One piece of work in progress. The key stays the same across restarts. */
export type FactoryJob =
  | {
      readonly type: "attempt";
      readonly key: string;
      readonly role: "worker" | "tester" | "reviewer" | "merge";
      readonly task: FactoryTask;
      readonly attempt: FactoryAttempt;
      /** Its agent was started, so it goes on while the factory is paused. */
      readonly started: boolean;
    }
  | {
      readonly type: "stage";
      readonly key: string;
      readonly role: "tester" | "reviewer";
      readonly stage: FactoryStage;
      readonly started: boolean;
    };

export type FactoryAttemptJob = Extract<FactoryJob, { readonly type: "attempt" }>;
export type FactoryStageJob = Extract<FactoryJob, { readonly type: "stage" }>;

const ATTEMPT_ROLES = {
  working: "worker",
  testing: "tester",
  reviewing: "reviewer",
  merging: "merge",
} as const;

/** Everything that should have an agent, or a merge, running for it. */
export function openFactoryJobs(snapshot: FactorySnapshot): ReadonlyArray<FactoryJob> {
  const { status } = snapshot.factory;
  if (status !== "running" && status !== "paused") return [];
  const tasks = new Map(snapshot.tasks.map((task) => [task.number, task] as const));
  const attempts = snapshot.attempts.flatMap((attempt): ReadonlyArray<FactoryJob> => {
    const task = tasks.get(attempt.taskNumber);
    if (task === undefined) return [];
    if (attempt.phase === "ended" || attempt.phase === "awaiting_human") return [];
    const role = ATTEMPT_ROLES[attempt.phase];
    return [
      {
        type: "attempt",
        key: `task/${attempt.taskNumber}/${attempt.ordinal}/${role}`,
        role,
        task,
        attempt,
        started: role === "merge" || attempt[`${role}ThreadId`] !== null,
      },
    ];
  });
  const stages = snapshot.stages.flatMap((stage): ReadonlyArray<FactoryJob> => {
    if (stage.status !== "checking" && stage.status !== "reviewing") return [];
    const role = stage.status === "checking" ? "tester" : "reviewer";
    return [
      {
        type: "stage",
        key: `stage/${stage.number}/${stage.check}/${role}`,
        role,
        stage,
        started: stage[`${role}ThreadId`] !== null,
      },
    ];
  });
  return [...attempts, ...stages];
}

export interface FactoryWake {
  /** Names the occasion, so it is told once however often the state is looked at. */
  readonly key: string;
  readonly summary: string;
  readonly text: string;
}

/** Starts the id of every message that wakes the orchestrator for this factory. */
export const factoryWakePrefix = (factoryId: FactoryId) => `factory-wake:${factoryId}:`;

const REPEATED_FAILURE =
  "It keeps being sent back, so find out why before you retry it: say in the note what to do differently, or choose another model. When only review findings hold it back, the work passed its test and every further attempt costs a new test and review: retry only for a finding a user would really run into. Dismiss or convert the others, and once no blocking one is open the task goes on by itself, without a retry.";

/** What the orchestrator has to hear about. Moves of a card it can read on its next turn are not. */
export function factoryWakes(snapshot: FactorySnapshot): ReadonlyArray<FactoryWake> {
  const { factory, stages, tasks, attempts } = snapshot;
  if (factory.status === "planning" || factory.status === "cancelled") return [];
  const wakes: Array<FactoryWake> = [];
  const asks = (who: string, request: FactoryAttempt["request"]) => {
    if (request?.kind !== "question") return;
    wakes.push({
      key: `request/${request.requestId}`,
      summary: `${who} has a question`,
      text: `${who} asked a question and waits for the answer. Read it with better_pending_request action read, threadId ${request.threadId}, and requestId ${request.requestId}. Answer it with action respond when the answer follows from the plan or the user's instructions; otherwise pass it on with factory_ask. If it is no longer pending, it was answered or dismissed.`,
    });
  };
  for (const attempt of attempts) asks(`Task #${attempt.taskNumber}`, attempt.request);
  for (const task of tasks) {
    if (task.attention?.audience !== "orchestrator") continue;
    const tries = attempts.filter((attempt) => attempt.taskNumber === task.number).length;
    const detail = task.attention.detail === null ? "" : `\n\n${task.attention.detail}`;
    wakes.push({
      key: `task/${task.number}/${tries}/${task.attention.kind}`,
      summary: `Task #${task.number} needs a decision`,
      text: `Task #${task.number} "${task.title}" stopped and needs your decision: ${task.attention.kind}.${task.attention.kind === "attempts_exhausted" ? ` ${REPEATED_FAILURE}` : ""}${detail}`,
    });
  }
  for (const stage of stages) {
    asks(`The check of stage ${stage.number}`, stage.request);
    if (stage.problem !== null) {
      wakes.push({
        key: `stage/${stage.number}/${stage.check}/problem`,
        summary: `Stage ${stage.number} did not pass its check`,
        text: `Stage ${stage.number} "${stage.title}" did not pass its check. Add tasks that fix it, or have it checked again.\n\n${stage.problem}`,
      });
    }
  }
  if (factory.status === "awaiting_approval") {
    const done = stages.findLast((stage) => stage.status === "done");
    wakes.push({
      key: `stage/${done?.number}/done`,
      summary: `Stage ${done?.number} is done`,
      text: `Stage ${done?.number} "${done?.title}" is done and waits for the user's approval. Tell the user briefly what it delivered and what to look at.`,
    });
  }
  if (factory.status === "completed") {
    wakes.push({
      key: "completed",
      summary: "The factory finished its plan",
      text: "Every stage of the plan is done. Read the outcome with factory_read, then tell the user what was done, how it was checked, and what was left out.",
    });
  }
  return wakes;
}
