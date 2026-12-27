import {
  type EnvironmentId,
  type FactoryAttempt,
  type FactoryColumn,
  type FactoryTask,
  type FactoryView,
  resolveFactoryTaskModel,
} from "@better-code/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  EyeIcon,
  FlaskConicalIcon,
  LockIcon,
  type LucideIcon,
  PlusIcon,
  SearchCodeIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  blockingTasks,
  currentStageNumber,
  factoryColumns,
  stageTasks,
  taskAttempts,
} from "./factoryBoard.logic";
import {
  FACTORY_ATTENTION_LABELS,
  FACTORY_COLUMN_LABELS,
  FACTORY_DIFFICULTY_LABELS,
  FACTORY_PHASE_LABELS,
} from "./factoryCopy";
import { FactoryModelLabel } from "./factoryModels";

export const FACTORY_COLUMN_ICONS: Record<
  FactoryColumn,
  { readonly Icon: LucideIcon; readonly className: string }
> = {
  todo: { Icon: CircleDashedIcon, className: "text-muted-foreground" },
  in_progress: { Icon: CircleDotDashedIcon, className: "text-info-foreground" },
  test: { Icon: FlaskConicalIcon, className: "text-warning-foreground" },
  review: { Icon: SearchCodeIcon, className: "text-violet-600 dark:text-violet-300" },
  done: { Icon: CircleCheckIcon, className: "text-success-foreground" },
};

interface BoardProps {
  readonly view: FactoryView;
  readonly environmentId: EnvironmentId;
  readonly selectedTask: number | null;
  readonly canEdit: boolean;
  readonly onSelectTask: (number: number) => void;
  readonly onAddTask: (stageNumber: number) => void;
}

/** While the plan is discussed, a column is a stage, so the whole plan is in view. */
export function FactoryPlanBoard(props: BoardProps) {
  const { stages, tasks } = props.view;
  return (
    <Columns count={stages.length}>
      {stages.map((stage) => {
        const listed = stageTasks(tasks, stage.number);
        return (
          <Column
            key={stage.number}
            label={stage.title}
            count={listed.length}
            icon={
              <span className="grid size-4.5 shrink-0 place-items-center rounded-full border text-2xs font-normal text-muted-foreground tabular-nums">
                {stage.number}
              </span>
            }
          >
            {stage.goal === "" ? null : (
              <p className="px-1 text-xs text-muted-foreground">{stage.goal}</p>
            )}
            {listed.map((task) => (
              <TaskCard key={task.number} task={task} planning {...props} />
            ))}
            <AddTask {...props} stageNumber={stage.number} />
          </Column>
        );
      })}
    </Columns>
  );
}

/** One stage at a time, with a column for each step a task goes through. */
export function FactoryStageBoard({
  stageNumber,
  onSelectStage,
  ...props
}: BoardProps & {
  readonly stageNumber: number;
  readonly onSelectStage: (number: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { stages, tasks } = props.view;
  const columns = factoryColumns(props.view);
  const listed = stageTasks(tasks, stageNumber);
  const current = currentStageNumber(stages);
  return (
    <>
      <div
        role="group"
        aria-label={gt`Stages`}
        className="flex shrink-0 gap-1 overflow-x-auto px-4 pt-2.5"
      >
        {stages.map((stage) => {
          const own = stageTasks(tasks, stage.number);
          const done = own.filter(({ column }) => column === "done").length;
          return (
            <Button
              key={stage.number}
              size="sm"
              variant={stage.number === stageNumber ? "secondary" : "ghost-muted"}
              aria-pressed={stage.number === stageNumber}
              aria-current={stage.number === current ? "step" : undefined}
              onClick={() => onSelectStage(stage.number)}
            >
              {stage.status === "done" ? (
                <CircleCheckIcon className="text-success-foreground" />
              ) : stage.problem === null ? (
                <span className="tabular-nums text-muted-foreground">{stage.number}</span>
              ) : (
                <TriangleAlertIcon className="text-warning-foreground" />
              )}
              <span className="max-w-56 truncate">{stage.title}</span>
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {done}/{own.length}
              </span>
            </Button>
          );
        })}
      </div>
      <Columns count={columns.length}>
        {columns.map((column) => {
          const { Icon, className } = FACTORY_COLUMN_ICONS[column];
          const inColumn = listed.filter((task) => task.column === column);
          return (
            <Column
              key={column}
              label={messages(FACTORY_COLUMN_LABELS[column])}
              count={inColumn.length}
              icon={<Icon aria-hidden className={cn("size-3.5 shrink-0", className)} />}
            >
              {inColumn.map((task) => (
                <TaskCard key={task.number} task={task} {...props} />
              ))}
              {column === "todo" && stages[stageNumber - 1]?.status !== "done" ? (
                <AddTask {...props} stageNumber={stageNumber} />
              ) : null}
            </Column>
          );
        })}
      </Columns>
    </>
  );
}

function Columns({ count, children }: { readonly count: number; readonly children: ReactNode }) {
  return (
    <div
      className="grid min-h-0 flex-1 gap-2 overflow-x-auto px-4 pt-3 pb-4"
      style={{ gridTemplateColumns: `repeat(${count}, minmax(10rem, 1fr))` }}
    >
      {children}
    </div>
  );
}

function Column({
  label,
  count,
  icon,
  children,
}: {
  readonly label: string;
  readonly count: number;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex min-h-0 flex-col rounded-lg bg-foreground/[0.035] dark:bg-foreground/[0.045]"
    >
      <h2 className="flex shrink-0 items-center gap-1.5 px-3 pt-2.5 pb-1.5 text-xs font-medium">
        {icon}
        <span className="truncate">{label}</span>
        <span className="ms-auto font-normal text-muted-foreground tabular-nums">{count}</span>
      </h2>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 pt-1">{children}</div>
    </section>
  );
}

function AddTask({
  stageNumber,
  canEdit,
  onAddTask,
}: Pick<BoardProps, "canEdit" | "onAddTask"> & { readonly stageNumber: number }) {
  if (!canEdit) return null;
  return (
    <div className="shrink-0">
      <Button size="xs" variant="ghost-muted" onClick={() => onAddTask(stageNumber)}>
        <PlusIcon />
        <T>Add a task</T>
      </Button>
    </div>
  );
}

function TaskCard({
  task,
  view,
  environmentId,
  selectedTask,
  planning = false,
  onSelectTask,
}: BoardProps & { readonly task: FactoryTask; readonly planning?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const { attempts, factory, tasks } = view;
  const [latest] = taskAttempts(attempts, task.number);
  const running = latest !== undefined && latest.phase !== "ended" ? latest : null;
  const blockedBy = planning ? task.dependsOn : blockingTasks(tasks, task);
  const model =
    (running ?? (task.column === "done" ? latest : undefined))?.model ??
    resolveFactoryTaskModel(factory, task)?.selection ??
    null;
  return (
    <button
      type="button"
      aria-pressed={selectedTask === task.number}
      onClick={() => onSelectTask(task.number)}
      className={cn(
        "w-full shrink-0 cursor-pointer rounded-lg border bg-card px-2.5 py-2 text-start text-sm outline-none transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selectedTask === task.number && "border-primary hover:border-primary",
      )}
    >
      <span
        className={cn(
          "block leading-snug font-medium break-words",
          task.column === "done" && "font-normal text-muted-foreground",
        )}
      >
        <span className="me-1.5 font-normal text-muted-foreground tabular-nums">
          #{task.number}
        </span>
        {task.title}
      </span>
      <span className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
        {model === null ? (
          <T>No model yet</T>
        ) : (
          <FactoryModelLabel
            environmentId={environmentId}
            projectId={factory.projectId}
            selection={model}
          />
        )}
        {planning ? (
          <span className="ms-auto shrink-0">
            {messages(FACTORY_DIFFICULTY_LABELS[task.difficulty])}
          </span>
        ) : null}
      </span>
      {task.column === "todo" && blockedBy.length > 0 ? (
        <CardLine Icon={LockIcon}>
          {gt`after ${{ tasks: blockedBy.map((number) => `#${number}`).join(", ") }}`}
        </CardLine>
      ) : null}
      {planning && task.needsHumanReview ? (
        <CardLine Icon={EyeIcon}>
          <T>you check it too</T>
        </CardLine>
      ) : null}
      <CardState task={task} running={running} />
    </button>
  );
}

/** What the card waits for, or what its agent is doing. */
function CardState({
  task,
  running,
}: {
  readonly task: FactoryTask;
  readonly running: FactoryAttempt | null;
}) {
  const messages = useMessages();
  if (task.attention !== null) {
    return (
      <CardLine Icon={TriangleAlertIcon} attention={task.attention.audience === "user"}>
        {messages(FACTORY_ATTENTION_LABELS[task.attention.kind])}
      </CardLine>
    );
  }
  if (running === null) return null;
  if (running.request !== null) {
    const forUser = running.request.kind === "approval" || running.request.proposal !== null;
    return (
      <CardLine Icon={TriangleAlertIcon} attention={forUser}>
        {forUser ? <T>Asks you something</T> : <T>Asked the orchestrator</T>}
      </CardLine>
    );
  }
  const { Icon } = FACTORY_COLUMN_ICONS[task.column];
  return <CardLine Icon={Icon}>{messages(FACTORY_PHASE_LABELS[running.phase])}</CardLine>;
}

function CardLine({
  Icon,
  attention = false,
  children,
}: {
  readonly Icon: LucideIcon;
  readonly attention?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "mt-1.5 flex items-start gap-1.5 text-xs text-muted-foreground",
        attention && "font-medium text-warning-foreground",
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
