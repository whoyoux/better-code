import {
  type EnvironmentId,
  factoryCost,
  type FactoryAttempt,
  type FactoryTask,
  type FactoryView,
  type ModelSelection,
  resolveFactoryTaskModel,
  type ThreadId,
} from "@better-code/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { CircleCheckIcon, CircleIcon, FileDiffIcon, MessagesSquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { attemptThreadId, taskAttempts } from "./factoryBoard.logic";
import { FACTORY_COLUMN_ICONS } from "./FactoryBoard";
import {
  FACTORY_ATTENTION_LABELS,
  FACTORY_COLUMN_LABELS,
  FACTORY_DIFFICULTY_LABELS,
  FACTORY_OUTCOME_LABELS,
  FACTORY_PHASE_LABELS,
} from "./factoryCopy";
import { useFactoryCostText } from "./FactoryCost";
import { FactoryFindings } from "./FactoryFindings";
import { FactoryModelField, FactoryModelLabel } from "./factoryModels";
import type { SendFactoryCommand } from "./factoryState";
import { FactoryTaskForm } from "./FactoryTaskForm";

interface TaskPanelProps {
  readonly view: FactoryView;
  readonly task: FactoryTask;
  readonly environmentId: EnvironmentId;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenDiff: (attempt: FactoryAttempt) => void;
  readonly onOpenFile: (threadId: ThreadId, file: string, line: number | null) => void;
  readonly onClose: () => void;
}

export function FactoryTaskPanel(props: TaskPanelProps) {
  const { canCommand, environmentId, onOpenDiff, onOpenThread, send, task, view } = props;
  const gt = useGT();
  const messages = useMessages();
  const costText = useFactoryCostText();
  const [editing, setEditing] = useState(false);
  const open = view.factory.endedAt === null && canCommand;
  const editable = open && task.column === "todo" && !task.cancelled;
  if (editing && editable) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <FactoryTaskForm
          view={view}
          environmentId={environmentId}
          stageNumber={task.stageNumber}
          task={task}
          onSubmit={(patch) => send({ type: "task.edit", taskNumber: task.number, patch })}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }
  const attempts = taskAttempts(view.attempts, task.number);
  const [latest] = attempts;
  const running = latest !== undefined && latest.phase !== "ended" ? latest : null;
  const model = resolveFactoryTaskModel(view.factory, task);
  const usage = view.usage.filter(({ taskNumber }) => taskNumber === task.number);
  const findings = view.findings.filter(({ taskNumber }) => taskNumber === task.number);
  const { Icon, className } = FACTORY_COLUMN_ICONS[task.column];
  const workerThreadId = latest?.workerThreadId ?? null;
  const tested = task.column === "done" || task.column === "review";
  const remove = async () => {
    const confirmed = await (requestConfirmDialog(
      gt`Remove #${{ number: task.number }} ${{ title: task.title }} from the plan?`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (confirmed && (await send({ type: "task.remove", taskNumber: task.number }))) {
      props.onClose();
    }
  };
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-sm">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className={cn("inline-flex items-center gap-1.5 font-medium", className)}>
            <Icon aria-hidden className="size-3.5" />
            {messages(FACTORY_COLUMN_LABELS[task.column])}
          </span>
          <span>{messages(FACTORY_DIFFICULTY_LABELS[task.difficulty])}</span>
          {usage.length === 0 ? null : (
            <span className="tabular-nums">{costText(factoryCost(usage))}</span>
          )}
        </div>
        <h2 className="text-base leading-snug font-semibold wrap-anywhere">{task.title}</h2>
        {task.description === "" ? null : (
          <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">
            {task.description}
          </p>
        )}
      </div>

      {task.attention === null ? null : (
        <TaskDecision
          key={`${task.attention.kind}:${latest?.ordinal ?? 0}`}
          {...props}
          canCommand={open}
          retryModel={model?.selection ?? latest?.model ?? null}
        />
      )}
      {running?.request == null ? null : (
        <div className="space-y-2 rounded-lg bg-warning-surface p-3">
          <p className="font-medium">
            {running.request.kind === "approval" ? (
              <T>The agent needs your permission</T>
            ) : running.request.proposal === null ? (
              <T>The agent asked the orchestrator</T>
            ) : (
              <T>The agent has a question for you</T>
            )}
          </p>
          {running.request.proposal === null ? null : (
            <p>
              <T>
                The orchestrator suggests: <Var>{running.request.proposal}</Var>
              </T>
            </p>
          )}
          <Button size="xs" onClick={() => onOpenThread(running.request!.threadId)}>
            <T context="open the conversation where an agent asks something">Answer</T>
          </Button>
        </div>
      )}

      {editable && task.attention === null ? (
        <PanelSection title={gt({ context: "AI model" })`Model`}>
          <FactoryModelField
            environmentId={environmentId}
            projectId={view.factory.projectId}
            value={task.cardModel}
            label={gt`Model for this task`}
            emptyLabel={gt`By difficulty`}
            onChange={(cardModel) =>
              void send({ type: "task.edit", taskNumber: task.number, patch: { cardModel } })
            }
          />
          {task.cardModel === null && model !== null ? (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {model.source === "rule" ? (
                <T>Your rule:</T>
              ) : model.source === "orchestrator" ? (
                <T>The orchestrator picked:</T>
              ) : (
                <T>From the last attempt:</T>
              )}
              <FactoryModelLabel
                environmentId={environmentId}
                projectId={view.factory.projectId}
                selection={model.selection}
              />
            </p>
          ) : null}
          {task.cardModel === null &&
          model?.source === "orchestrator" &&
          task.orchestratorPick !== null &&
          task.orchestratorPick.reason !== "" ? (
            <p className="text-xs text-muted-foreground">{task.orchestratorPick.reason}</p>
          ) : null}
        </PanelSection>
      ) : null}

      <PanelSection title={gt`Acceptance criteria`}>
        <ul className="space-y-1">
          {task.acceptanceCriteria.map((criterion) => (
            <li key={criterion} className="flex gap-2">
              {tested ? (
                <CircleCheckIcon
                  aria-label={gt`Passed the test`}
                  className="mt-0.5 size-3.5 shrink-0 text-success-foreground"
                />
              ) : (
                <CircleIcon
                  aria-hidden
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                />
              )}
              <span className="wrap-anywhere">{criterion}</span>
            </li>
          ))}
        </ul>
      </PanelSection>

      {findings.length === 0 ? null : (
        <PanelSection title={gt`Review comments`}>
          <FactoryFindings
            findings={findings}
            canCommand={open}
            send={send}
            onOpenFile={
              workerThreadId === null
                ? null
                : (file, line) => props.onOpenFile(workerThreadId, file, line)
            }
          />
        </PanelSection>
      )}

      {attempts.length === 0 ? null : (
        <PanelSection title={gt`Attempts`}>
          <ul className="divide-y">
            {attempts.map((attempt) => (
              <Attempt
                key={attempt.ordinal}
                attempt={attempt}
                environmentId={environmentId}
                view={view}
                onOpenThread={onOpenThread}
              />
            ))}
          </ul>
        </PanelSection>
      )}

      <div className="flex flex-wrap gap-2">
        {latest === undefined || attemptThreadId(latest) === null ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenThread(attemptThreadId(latest)!)}
          >
            <MessagesSquareIcon />
            <T>Conversation</T>
          </Button>
        )}
        {latest === undefined || workerThreadId === null ? null : (
          <Button size="sm" variant="outline" onClick={() => onOpenDiff(latest)}>
            <FileDiffIcon />
            <T context="code changes">Diff</T>
          </Button>
        )}
        {editable ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <T>Edit</T>
            </Button>
            <Button size="sm" variant="ghost-destructive" onClick={() => void remove()}>
              <T>Remove</T>
            </Button>
          </>
        ) : null}
        {open &&
        running !== null &&
        running.phase !== "awaiting_human" &&
        running.phase !== "merging" ? (
          <Button
            size="sm"
            variant="ghost-destructive"
            onClick={() => void send({ type: "task.stop", taskNumber: task.number })}
          >
            <T context="stop a running task">Stop</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** What the user can do about a task that cannot go on by itself. */
function TaskDecision({
  task,
  view,
  environmentId,
  canCommand,
  send,
  retryModel,
}: TaskPanelProps & { readonly retryModel: ModelSelection | null }) {
  const gt = useGT();
  const messages = useMessages();
  const [note, setNote] = useState("");
  const [model, setModel] = useState(retryModel);
  const [busy, setBusy] = useState(false);
  const attention = task.attention!;
  const human = attention.kind === "human_review";
  const act = async (command: Parameters<SendFactoryCommand>[0]) => {
    setBusy(true);
    await send(command);
    setBusy(false);
  };
  const written = note.trim();
  return (
    <div className="space-y-2.5 rounded-lg bg-warning-surface p-3">
      <p className="font-medium">{messages(FACTORY_ATTENTION_LABELS[attention.kind])}</p>
      {attention.detail === null ? null : (
        <p className="whitespace-pre-wrap wrap-anywhere">{attention.detail}</p>
      )}
      {attention.audience === "orchestrator" ? (
        <p className="text-xs text-muted-foreground">
          <T>The orchestrator is looking at this. You can also decide yourself.</T>
        </p>
      ) : null}
      {canCommand ? (
        <>
          <Textarea
            size="sm"
            rows={2}
            value={note}
            aria-label={human ? gt`What should change` : gt`Note for the next attempt`}
            placeholder={human ? gt`What should change` : gt`Note for the next attempt, optional`}
            onChange={(event) => setNote(event.target.value)}
          />
          {human ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void act({ type: "task.accept", taskNumber: task.number })}
              >
                <T context="accept finished work">Accept</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || written === ""}
                onClick={() =>
                  void act({ type: "task.sendBack", taskNumber: task.number, note: written })
                }
              >
                <T>Send back</T>
              </Button>
            </div>
          ) : (
            <>
              <FactoryModelField
                environmentId={environmentId}
                projectId={view.factory.projectId}
                value={model}
                label={gt`Model for the next attempt`}
                emptyLabel={gt`Choose a model`}
                onChange={setModel}
              />
              <Button
                size="sm"
                disabled={busy || model === null}
                onClick={() =>
                  void act({
                    type: "task.retry",
                    taskNumber: task.number,
                    // Sent only when changed: a model the user sends becomes the card's own.
                    ...(model === null || model === retryModel ? {} : { model }),
                    ...(written === "" ? {} : { note: written }),
                  })
                }
              >
                <T>Try again</T>
              </Button>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function Attempt({
  attempt,
  environmentId,
  view,
  onOpenThread,
}: Pick<TaskPanelProps, "environmentId" | "onOpenThread" | "view"> & {
  readonly attempt: FactoryAttempt;
}) {
  const messages = useMessages();
  const threads = [
    ["worker", attempt.workerThreadId],
    ["tester", attempt.testerThreadId],
    ["reviewer", attempt.reviewerThreadId],
  ] as const;
  return (
    <li className="space-y-1 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground tabular-nums">{attempt.ordinal}.</span>
        <FactoryModelLabel
          environmentId={environmentId}
          projectId={view.factory.projectId}
          selection={attempt.model}
        />
        <span className="ms-auto shrink-0 text-muted-foreground">
          {messages(
            attempt.outcome === null
              ? FACTORY_PHASE_LABELS[attempt.phase]
              : FACTORY_OUTCOME_LABELS[attempt.outcome],
          )}
        </span>
      </div>
      {attempt.workSummary === null ? null : (
        <p className="line-clamp-4 text-sm wrap-anywhere">{attempt.workSummary}</p>
      )}
      {attempt.testSummary === null || attempt.testSummary === attempt.note ? null : (
        <p className="line-clamp-4 text-muted-foreground wrap-anywhere">{attempt.testSummary}</p>
      )}
      {attempt.note === null ? null : (
        <p className="line-clamp-4 text-muted-foreground wrap-anywhere">{attempt.note}</p>
      )}
      <div className="flex gap-1">
        {threads.map(([role, threadId]) =>
          threadId === null ? null : (
            <Button
              key={role}
              size="xs"
              variant="ghost-muted"
              onClick={() => onOpenThread(threadId)}
            >
              {role === "worker" ? (
                <T context="open the conversation of the agent that wrote the code">Work</T>
              ) : role === "tester" ? (
                <T context="open the conversation of the agent that tested the code">Test</T>
              ) : (
                <T context="open the conversation of the agent that reviewed the code">Review</T>
              )}
            </Button>
          ),
        )}
      </div>
    </li>
  );
}

function PanelSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
