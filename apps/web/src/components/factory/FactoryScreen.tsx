import { scopeProjectRef, scopeThreadRef } from "@better-code/client-runtime/environment";
import {
  type FactoryAttempt,
  type FactorySummary,
  type FactoryView,
  type ScopedThreadRef,
  type ThreadId,
} from "@better-code/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowLeftIcon,
  EllipsisIcon,
  FactoryIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useDiffPanelStore } from "../../diffPanelStore";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell, useProject, useQuietThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import { ChatHeader } from "../chat/ChatHeader";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import WorkflowThreadPane from "../workflows/WorkflowThreadPane";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { currentStageNumber } from "./factoryBoard.logic";
import { FactoryPlanBoard, FactoryStageBoard } from "./FactoryBoard";
import { FACTORY_STAGE_STATUS_LABELS, FACTORY_STATUS_LABELS } from "./factoryCopy";
import { FactoryCostButton } from "./FactoryCost";
import { FactoryFindings } from "./FactoryFindings";
import { FactoryOptionsButton, FactoryRunBar } from "./FactoryOptions";
import { FactoryReport } from "./FactoryReport";
import { type SendFactoryCommand, useFactoryCommand, useFactoryView } from "./factoryState";
import { FactoryTaskForm } from "./FactoryTaskForm";
import { FactoryTaskPanel } from "./FactoryTaskPanel";
import { FactoryTimeline } from "./FactoryTimeline";
import { FactoryWaiting } from "./FactoryWaiting";

type Side =
  | { readonly kind: "chat" }
  | { readonly kind: "timeline" }
  | { readonly kind: "task"; readonly number: number }
  /** An agent's conversation, over the task it was opened from. */
  | { readonly kind: "thread"; readonly threadId: ThreadId; readonly from: number | null };

/** A thread that runs a factory: its board, with the orchestrator's chat beside it. */
export function FactoryScreen({
  threadRef,
  summary,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly summary: FactorySummary;
}) {
  const { environmentId } = threadRef;
  const [fullChat, setFullChat] = useState(false);
  const { data: view, error } = useFactoryView(environmentId, summary.id);
  const { canCommand, send } = useFactoryCommand(environmentId, summary.id);
  if (fullChat) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ChatView environmentId={environmentId} threadId={threadRef.threadId} routeKind="server" />
        <div className="absolute start-4 top-(--workspace-topbar-height) z-20 pt-3">
          <Button size="sm" variant="outline" onClick={() => setFullChat(false)}>
            <FactoryIcon />
            <T>Back to the board</T>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <FactoryLayout
      threadRef={threadRef}
      summary={summary}
      view={view}
      error={error}
      canCommand={canCommand}
      send={send}
      onOpenFullChat={() => setFullChat(true)}
    />
  );
}

function FactoryLayout({
  threadRef,
  summary,
  view,
  error,
  canCommand,
  send,
  onOpenFullChat,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly summary: FactorySummary;
  readonly view: FactoryView | null;
  readonly error: string | null;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenFullChat: () => void;
}) {
  const { environmentId } = threadRef;
  const navigate = useNavigate();
  const [side, setSide] = useState<Side>({ kind: "chat" });
  const [addingTo, setAddingTo] = useState<number | null>(null);
  const openThreadPage = (threadId: ThreadId) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  const openThread = (threadId: ThreadId) =>
    setSide((current) =>
      threadId === threadRef.threadId
        ? { kind: "chat" }
        : {
            kind: "thread",
            threadId,
            from:
              current.kind === "task"
                ? current.number
                : current.kind === "thread"
                  ? current.from
                  : null,
          },
    );
  const openDiff = (attempt: FactoryAttempt) => {
    if (attempt.workerThreadId === null) return;
    const worker = scopeThreadRef(environmentId, attempt.workerThreadId);
    const branch = view?.factory.workspace?.branch ?? null;
    // Once merged, the task's branch holds nothing the factory's does not, so its turn is shown.
    const turnId =
      attempt.outcome === "passed" ? readThreadShell(worker)?.latestRun?.runId : undefined;
    if (turnId === undefined) {
      useDiffPanelStore.getState().selectBranchBaseRef(worker, branch);
    } else {
      useDiffPanelStore.getState().selectTurn(worker, turnId);
    }
    useRightPanelStore.getState().open(worker, "diff");
    openThreadPage(attempt.workerThreadId);
  };
  const openFile = (threadId: ThreadId, file: string, line: number | null) => {
    useRightPanelStore
      .getState()
      .openFile(scopeThreadRef(environmentId, threadId), file, line ?? undefined);
    openThreadPage(threadId);
  };
  const selectedTask =
    view !== null && side.kind === "task"
      ? view.tasks.find(({ number, cancelled }) => number === side.number && !cancelled)
      : undefined;
  // A task the orchestrator removed meanwhile leaves the chat in its place.
  const shown: Side = side.kind === "task" && selectedTask === undefined ? { kind: "chat" } : side;
  const selectedNumber =
    shown.kind === "task" ? shown.number : shown.kind === "thread" ? shown.from : null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <FactoryHeader
        threadRef={threadRef}
        summary={summary}
        view={view}
        canCommand={canCommand}
        send={send}
        onOpenFullChat={onOpenFullChat}
        onOpenThread={openThreadPage}
        onOpenTimeline={() => setSide({ kind: "timeline" })}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {view === null ? (
            <p className="p-4 text-sm text-muted-foreground" role="status">
              {error ?? <T>Loading the board…</T>}
            </p>
          ) : (
            <>
              <FactoryWaiting
                view={view}
                canCommand={canCommand}
                send={send}
                onOpenThread={openThread}
                onOpenTask={(number) => setSide({ kind: "task", number })}
              />
              <FactoryBoardArea
                view={view}
                environmentId={environmentId}
                canCommand={canCommand}
                send={send}
                selectedTask={selectedNumber}
                onSelectTask={(number) =>
                  setSide((current) =>
                    current.kind === "task" && current.number === number
                      ? { kind: "chat" }
                      : { kind: "task", number },
                  )
                }
                onAddTask={setAddingTo}
                onOpenThread={openThread}
              />
            </>
          )}
        </div>
        <aside className="relative flex min-h-0 w-[clamp(20rem,30%,28rem)] shrink-0 flex-col border-s">
          {shown.kind === "chat" ? (
            <WorkflowThreadPane threadRef={threadRef} onOpenFull={onOpenFullChat} />
          ) : (
            <SidePanel
              title={
                shown.kind === "task" ? (
                  <T>
                    Task #<Var>{shown.number}</Var>
                  </T>
                ) : shown.kind === "timeline" ? (
                  <T context="everything that happened in a factory">Timeline</T>
                ) : (
                  <T>Agent's conversation</T>
                )
              }
              onBack={
                shown.kind === "thread" && shown.from !== null
                  ? () => setSide({ kind: "task", number: shown.from! })
                  : null
              }
              onClose={() => setSide({ kind: "chat" })}
            >
              {shown.kind === "thread" ? (
                <WorkflowThreadPane
                  key={shown.threadId}
                  threadRef={scopeThreadRef(environmentId, shown.threadId)}
                />
              ) : shown.kind === "timeline" ? (
                view === null ? null : (
                  <FactoryTimeline
                    view={view}
                    environmentId={environmentId}
                    onOpenTask={(number) => setSide({ kind: "task", number })}
                  />
                )
              ) : view === null || selectedTask === undefined ? null : (
                <FactoryTaskPanel
                  key={selectedTask.number}
                  view={view}
                  task={selectedTask}
                  environmentId={environmentId}
                  canCommand={canCommand}
                  send={send}
                  onOpenThread={openThread}
                  onOpenDiff={openDiff}
                  onOpenFile={openFile}
                  onClose={() => setSide({ kind: "chat" })}
                />
              )}
            </SidePanel>
          )}
        </aside>
      </div>
      <Dialog
        open={addingTo !== null}
        onOpenChange={(open) => {
          if (!open) setAddingTo(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>New task</T>
            </DialogTitle>
            <DialogDescription>
              {addingTo === null ? null : (
                <T>
                  It joins stage <Var>{addingTo}</Var>.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {addingTo === null || view === null ? null : (
              <FactoryTaskForm
                view={view}
                environmentId={environmentId}
                stageNumber={addingTo}
                task={null}
                onSubmit={(values) =>
                  send({
                    type: "task.add",
                    task: {
                      title: "",
                      description: "",
                      acceptanceCriteria: [],
                      dependsOn: [],
                      difficulty: "medium",
                      needsHumanReview: false,
                      cardModel: null,
                      ...values,
                      stageNumber: addingTo,
                      orchestratorPick: null,
                    },
                  })
                }
                onCancel={() => setAddingTo(null)}
              />
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function SidePanel({
  title,
  onBack,
  onClose,
  children,
}: {
  readonly title: ReactNode;
  readonly onBack: (() => void) | null;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b px-2">
        {onBack === null ? null : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Back to the task`}
            onClick={onBack}
          >
            <ArrowLeftIcon className="rtl:rotate-180" />
          </Button>
        )}
        <h2 className="min-w-0 flex-1 truncate ps-2 text-sm font-medium">{title}</h2>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Back to the orchestrator`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      {children}
    </>
  );
}

function FactoryHeader({
  threadRef,
  summary,
  view,
  canCommand,
  send,
  onOpenFullChat,
  onOpenThread,
  onOpenTimeline,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly summary: FactorySummary;
  readonly view: FactoryView | null;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenFullChat: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenTimeline: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const shell = useQuietThreadShell(threadRef);
  const projectRef = scopeProjectRef(threadRef.environmentId, summary.projectId);
  const project = useProject(projectRef);
  const newThread = useNewThreadHandler();
  const status = view?.factory.status ?? summary.status;
  const open = status !== "completed" && status !== "cancelled";
  const cancel = async () => {
    const confirmed = await (requestConfirmDialog(
      gt`Cancel this factory? Its agents stop and it cannot be continued. Finished work stays on its branch.`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (confirmed) void send({ type: "factory.cancel" });
  };
  return (
    <WorkspacePageHeader electron={isElectron} className="border-b">
      <div className="flex min-w-0 flex-1 items-center">
        <ChatHeader
          activeThreadEnvironmentId={threadRef.environmentId}
          activeThreadId={threadRef.threadId}
          isServerThread
          activeThreadTitle={shell?.title ?? summary.title}
          activeProject={project}
          parentThreadLink={null}
          onOpenThread={onOpenThread}
          rightPanelOpen={false}
          onNewThreadInProject={() => void newThread(projectRef)}
        />
      </div>
      <div className="flex shrink-0 items-center gap-2 text-sm">
        <span className="text-muted-foreground">{messages(FACTORY_STATUS_LABELS[status])}</span>
        {summary.totalTasks === 0 ? null : (
          <span className="text-muted-foreground tabular-nums">
            <T>
              <Var>{summary.doneTasks}</Var> of <Var>{summary.totalTasks}</Var>
            </T>
          </span>
        )}
        {view === null ? null : (
          <FactoryCostButton
            usage={view.usage}
            tasks={view.tasks}
            limitUsd={view.factory.costLimitUsd}
          />
        )}
        {status === "running" ? (
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="outline" disabled={!canCommand} />}>
              <PauseIcon />
              <T context="pause a running factory">Pause</T>
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => void send({ type: "factory.pause" })}>
                <T>Let agents finish what they are doing</T>
              </MenuItem>
              <MenuItem onClick={() => void send({ type: "factory.pause", stopRunning: true })}>
                <T>Stop agents now</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : status === "paused" ? (
          <Button
            size="xs"
            disabled={!canCommand}
            onClick={() => void send({ type: "factory.resume" })}
          >
            <PlayIcon />
            <T context="continue a paused factory">Resume</T>
          </Button>
        ) : null}
        {view !== null && open && status !== "planning" ? (
          <FactoryOptionsButton
            view={view}
            environmentId={threadRef.environmentId}
            canCommand={canCommand}
            send={send}
          />
        ) : null}
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" aria-label={gt`More actions`} />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onOpenTimeline}>
              <HistoryIcon />
              <T context="everything that happened in a factory">Timeline</T>
            </MenuItem>
            <MenuItem onClick={onOpenFullChat}>
              <MessagesSquareIcon />
              <T>Show the chat only</T>
            </MenuItem>
            {open ? (
              <MenuItem variant="destructive" disabled={!canCommand} onClick={() => void cancel()}>
                <SquareIcon />
                <T>Cancel the factory</T>
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
    </WorkspacePageHeader>
  );
}

function FactoryBoardArea({
  view,
  environmentId,
  canCommand,
  send,
  selectedTask,
  onSelectTask,
  onAddTask,
  onOpenThread,
}: {
  readonly view: FactoryView;
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly selectedTask: number | null;
  readonly onSelectTask: (number: number) => void;
  readonly onAddTask: (stageNumber: number) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [showBoard, setShowBoard] = useState(false);
  const gt = useGT();
  const { factory, stages } = view;
  const current = currentStageNumber(stages);
  const stageNumber = stages.some(({ number }) => number === picked) ? picked : current;
  const board = {
    view,
    environmentId,
    selectedTask,
    canEdit: canCommand && factory.endedAt === null,
    onSelectTask,
    onAddTask,
  };
  if (stages.length === 0 || stageNumber === null) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FactoryIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No plan yet</T>
            </EmptyTitle>
            <EmptyDescription>
              {factory.endedAt === null ? (
                <T>
                  Agree on the work with the orchestrator in the chat. Its stages and tasks appear
                  here, and nothing starts before you press Run.
                </T>
              ) : (
                <T>This factory ended before it had a plan.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }
  if (factory.status === "planning") {
    return (
      <>
        <FactoryPlanBoard {...board} />
        <FactoryRunBar
          view={view}
          environmentId={environmentId}
          canCommand={canCommand}
          send={send}
        />
      </>
    );
  }
  const ended = factory.endedAt !== null;
  const switcher = ended ? (
    <div className="shrink-0 px-4 pt-3">
      <ToggleGroup
        aria-label={gt`What to show of the finished factory`}
        value={[showBoard ? "board" : "report"]}
        onValueChange={([next]) => {
          if (next !== undefined) setShowBoard(next === "board");
        }}
      >
        <ToggleGroupItem value="report">
          <T context="summary of what a finished factory did">Report</T>
        </ToggleGroupItem>
        <ToggleGroupItem value="board">
          <T context="the board with the tasks of a factory">Board</T>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  ) : null;
  if (ended && !showBoard) {
    return (
      <>
        {switcher}
        <FactoryReport
          view={view}
          environmentId={environmentId}
          send={send}
          onOpenTask={onSelectTask}
        />
      </>
    );
  }
  return (
    <>
      {switcher}
      <FactoryStageBoard {...board} stageNumber={stageNumber} onSelectStage={setPicked} />
      <StageFooter
        view={view}
        stageNumber={stageNumber}
        canCommand={canCommand}
        send={send}
        onOpenThread={onOpenThread}
      />
    </>
  );
}

/** Tests and review of a whole stage, which no card shows. */
function StageFooter({
  view,
  stageNumber,
  canCommand,
  send,
  onOpenThread,
}: {
  readonly view: FactoryView;
  readonly stageNumber: number;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const messages = useMessages();
  const stage = view.stages.find(({ number }) => number === stageNumber);
  if (stage === undefined) return null;
  const checking = stage.status === "checking" || stage.status === "reviewing";
  const findings = view.findings.filter(
    (finding) => finding.stageNumber === stageNumber && finding.taskNumber === null,
  );
  const threadId = stage.status === "reviewing" ? stage.reviewerThreadId : stage.testerThreadId;
  if (!checking && stage.problem === null && findings.length === 0) return null;
  return (
    <section className="max-h-64 shrink-0 space-y-2 overflow-y-auto border-t px-4 py-3 text-sm">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 font-medium">
          {stage.problem !== null ? (
            <T>The stage as a whole did not pass</T>
          ) : checking ? (
            messages(FACTORY_STAGE_STATUS_LABELS[stage.status])
          ) : (
            <T>Review of the whole stage</T>
          )}
        </h2>
        {threadId === null ? null : (
          <Button size="xs" variant="outline" onClick={() => onOpenThread(threadId)}>
            <T>Conversation</T>
          </Button>
        )}
        {stage.problem !== null && stage.status === "active" ? (
          <Button
            size="xs"
            disabled={!canCommand}
            onClick={() => void send({ type: "stage.recheck", stageNumber })}
          >
            <T>Check again</T>
          </Button>
        ) : null}
      </div>
      {stage.problem === null ? null : (
        <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">{stage.problem}</p>
      )}
      {findings.length === 0 ? null : (
        <FactoryFindings
          findings={findings}
          canCommand={canCommand && view.factory.endedAt === null}
          send={send}
          onOpenFile={null}
        />
      )}
    </section>
  );
}
