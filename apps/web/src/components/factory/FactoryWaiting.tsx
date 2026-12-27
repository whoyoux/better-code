import {
  type FactoryView,
  type FactoryWaiting as Waiting,
  factoryWaiting,
  type ThreadId,
} from "@better-code/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { FACTORY_ATTENTION_LABELS } from "./factoryCopy";
import { RaiseFactoryCostLimit } from "./FactoryCostLimit";
import type { SendFactoryCommand } from "./factoryState";

/** Everything only the user can move on, above the board. The plan has its own bar. */
export function FactoryWaiting({
  view,
  canCommand,
  send,
  onOpenThread,
  onOpenTask,
}: {
  readonly view: FactoryView;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenTask: (number: number) => void;
}) {
  const gt = useGT();
  const waiting = factoryWaiting(view).filter(({ kind }) => kind !== "plan");
  if (waiting.length === 0) return null;
  return (
    <section
      aria-label={gt`Waiting for you`}
      className="mx-4 mt-3 max-h-48 shrink-0 divide-y divide-warning/20 overflow-y-auto rounded-lg bg-warning-surface"
    >
      {waiting.map((item) => (
        <WaitingRow
          key={waitingKey(item)}
          item={item}
          view={view}
          canCommand={canCommand}
          send={send}
          onOpenThread={onOpenThread}
          onOpenTask={onOpenTask}
        />
      ))}
    </section>
  );
}

function waitingKey(item: Waiting): string {
  switch (item.kind) {
    case "request":
      return `request:${item.request.requestId}`;
    case "attention":
      return `task:${item.taskNumber}`;
    case "stage_approval":
      return `stage:${item.stageNumber}`;
    default:
      return item.kind;
  }
}

function WaitingRow({
  item,
  view,
  canCommand,
  send,
  onOpenThread,
  onOpenTask,
}: {
  readonly item: Waiting;
  readonly view: FactoryView;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenTask: (number: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const taskName = (number: number) =>
    `#${number} ${view.tasks.find((task) => task.number === number)?.title ?? ""}`.trim();
  switch (item.kind) {
    case "plan":
      return null;
    case "stage_approval":
      return (
        <Row
          title={gt`Stage ${{ number: item.stageNumber }} is done`}
          action={
            <Button
              size="xs"
              disabled={!canCommand}
              onClick={() => void send({ type: "stage.approve" })}
            >
              <T>Start the next stage</T>
            </Button>
          }
        />
      );
    case "problem":
      return (
        <Row
          title={gt`The factory paused itself`}
          detail={item.detail}
          action={
            <Button
              size="xs"
              disabled={!canCommand}
              onClick={() => void send({ type: "factory.resume" })}
            >
              <T context="continue a paused factory">Resume</T>
            </Button>
          }
        />
      );
    case "cost_limit":
      return (
        <Row
          title={gt`The cost limit is reached`}
          detail={
            <T>Tasks in progress are finished. Nothing new starts until you raise the limit.</T>
          }
          action={
            <RaiseFactoryCostLimit
              key={view.factory.costLimitUsd}
              view={view}
              canCommand={canCommand}
              send={send}
            />
          }
        />
      );
    case "request":
      return (
        <Row
          title={
            item.taskNumber === null
              ? gt`Checks of stage ${{ number: item.stageNumber ?? 0 }}`
              : taskName(item.taskNumber)
          }
          detail={
            item.request.kind === "approval" ? (
              <T>The agent needs your permission</T>
            ) : (
              <T>
                The orchestrator suggests: <Var>{item.request.proposal}</Var>
              </T>
            )
          }
          action={
            <Button size="xs" onClick={() => onOpenThread(item.request.threadId)}>
              <T context="open the conversation where an agent asks something">Answer</T>
            </Button>
          }
        />
      );
    case "attention":
      return (
        <Row
          title={taskName(item.taskNumber)}
          detail={messages(FACTORY_ATTENTION_LABELS[item.attention.kind])}
          action={
            <Button size="xs" onClick={() => onOpenTask(item.taskNumber)}>
              <T context="open a task to decide about it">Open</T>
            </Button>
          }
        />
      );
  }
}

function Row({
  title,
  detail,
  action,
}: {
  readonly title: string;
  readonly detail?: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 px-3 py-2 text-sm">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0 text-warning-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{title}</p>
        {detail === undefined ? null : (
          <p className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">{detail}</p>
        )}
      </div>
      {action}
    </div>
  );
}
