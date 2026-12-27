import { scopeProjectRef, scopeThreadRef } from "@better-code/client-runtime/environment";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { FactoryIcon, TriangleAlertIcon } from "lucide-react";

import { isElectron } from "../../env";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useProject,
  useProjects,
  useQuietThreadShell,
  useVisibleThreadShells,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ProjectFavicon } from "../ProjectFavicon";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { FACTORY_STATUS_LABELS } from "./factoryCopy";
import { useFactoryCostText } from "./FactoryCost";
import { type ListedFactory, useAllFactories, useFactoryEnvironmentIds } from "./factoryState";

/** Every factory, of every project. */
export function FactoryPage() {
  const gt = useGT();
  const enabled = useFactoryEnvironmentIds().length > 0;
  const { factories, loading } = useAllFactories();
  const open = factories.filter(({ endedAt }) => endedAt === null);
  const ended = factories.filter(({ endedAt }) => endedAt !== null);
  return (
    <SidebarInset
      {...workspaceAreaProps("factory", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`AI Factory breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>AI Factory</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <NewFactoryButton />
        </WorkspacePageHeader>
        {factories.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {loading ? (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Loading factories…</T>
              </p>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FactoryIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    {enabled ? <T>No factories yet</T> : <T>AI Factory is off</T>}
                  </EmptyTitle>
                  <EmptyDescription>
                    {enabled ? (
                      <T>
                        Describe what you want to build. An orchestrator plans it with you, then
                        agents build, test and review it on a board.
                      </T>
                    ) : (
                      <T>Turn it on in Labs to plan work on a board and let agents do it.</T>
                    )}
                  </EmptyDescription>
                </EmptyHeader>
                {enabled ? null : (
                  <EmptyContent>
                    <Button size="sm" render={<Link to="/settings/labs" />}>
                      <T>Open Labs</T>
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}
          </div>
        ) : (
          <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
              {open.length === 0 ? null : (
                <FactoryList
                  label={gt({ context: "AI factories that have not ended" })`Open`}
                  factories={open}
                />
              )}
              {ended.length === 0 ? null : (
                <FactoryList
                  label={gt({ context: "AI factories that are over" })`Ended`}
                  factories={ended}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

/** Opens a new thread in the last used project, with the factory already turned on. */
function NewFactoryButton() {
  const environmentIds = useFactoryEnvironmentIds();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const newThread = useNewThreadHandler();
  const project = sortScopedProjectsForSidebar(
    projects.filter(
      ({ archivedAt, environmentId }) =>
        archivedAt == null && environmentIds.includes(environmentId),
    ),
    threads,
    "updated_at",
  )[0];
  if (project === undefined) return null;
  const start = async () => {
    const opened = await newThread(scopeProjectRef(project.environmentId, project.id));
    if (opened !== null) {
      useComposerDraftStore.getState().setDraftThreadContext(opened.draftId, { factory: true });
    }
  };
  return (
    <Button size="sm" onClick={() => void start()}>
      <T>New factory</T>
    </Button>
  );
}

function FactoryList({
  label,
  factories,
}: {
  readonly label: string;
  readonly factories: ReadonlyArray<ListedFactory>;
}) {
  return (
    <section aria-label={label} className="space-y-1.5">
      <h2 className="px-3 text-xs font-medium text-muted-foreground">{label}</h2>
      <ul className="divide-y rounded-lg border">
        {factories.map((factory) => (
          <li key={`${factory.environmentId}:${factory.id}`}>
            <FactoryRow factory={factory} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function FactoryRow({ factory }: { readonly factory: ListedFactory }) {
  const messages = useMessages();
  const costText = useFactoryCostText();
  const threadRef = scopeThreadRef(factory.environmentId, factory.orchestratorThreadId);
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(scopeProjectRef(factory.environmentId, factory.projectId));
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(threadRef)}
      className="flex items-center gap-3 px-3 py-2.5 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{shell?.title ?? factory.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {project === null ? null : (
            <>
              <ProjectFavicon project={project} className="size-3" />
              <span className="truncate">{project.title}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span>{messages(FACTORY_STATUS_LABELS[factory.status])}</span>
        </span>
      </span>
      {factory.waiting > 0 ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-warning-foreground">
          <TriangleAlertIcon aria-hidden className="size-3.5" />
          <T>Waiting for you</T>
        </span>
      ) : null}
      <span className="w-20 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
        <T>
          <Var>{factory.doneTasks}</Var> of <Var>{factory.totalTasks}</Var>
        </T>
      </span>
      <span className="min-w-28 shrink-0 text-end text-xs tabular-nums">
        {costText(factory.cost)}
      </span>
    </Link>
  );
}
