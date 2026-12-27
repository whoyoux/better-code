import { scopeProjectRef, scopeThreadRef } from "@better-code/client-runtime/environment";
import { thrownErrorMessage } from "@better-code/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@better-code/client-runtime/state/runtime";
import type { EnvironmentId, Factory, FactoryWorkspace } from "@better-code/contracts";
import { useAtomValue } from "@effect/atom-react";
import { select, T, useGT, useMessages, Var } from "gt-react";
import { CircleCheckIcon, FileDiffIcon } from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { randomUUID } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { getSourceControlPresentation } from "../../sourceControlPresentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useGitStackedAction } from "../../state/sourceControlActions";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { changeRequestTermKind } from "../pullRequest/changeRequestTerm";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { stackedThreadToast } from "../ui/toastHelpers";
import { factoryMergeErrorText } from "./factoryCopy";

/** Where the finished work can go. Nothing here happens by itself. */
export function FactoryResultActions({
  factory,
  workspace,
  environmentId,
}: {
  readonly factory: Factory;
  readonly workspace: FactoryWorkspace;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const newThread = useNewThreadHandler();
  const openPrLink = useOpenPrLink();
  const [merging, setMerging] = useState(false);
  const canMerge = useAtomValue(serverEnvironment.factoryMerge.permissionAtom(environmentId));
  const merge = useAtomCommand(serverEnvironment.factoryMerge, {
    label: "factory merge",
    reportFailure: false,
  });
  const cwd = workspace.worktreePath;
  const { data: status } = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId, input: { cwd } }),
  );
  const source = getSourceControlPresentation(status?.sourceControlProvider);
  const term = changeRequestTermKind(source.terminology);
  const publish = useGitStackedAction({ environmentId, cwd });
  const { baseBranch, branch } = workspace;
  const pullRequest = status?.pr ?? null;

  const viewChanges = async () => {
    const opened = await newThread(scopeProjectRef(environmentId, factory.projectId), {
      branch,
      worktreePath: cwd,
      envMode: "worktree",
    });
    if (opened === null) return;
    // The project's open draft may be one that was about to start a factory.
    useComposerDraftStore.getState().setDraftThreadContext(opened.draftId, { factory: false });
    const draft = scopeThreadRef(environmentId, opened.threadId);
    // Once merged, the base branch holds all of it, so only the commit it started from tells.
    useDiffPanelStore.getState().selectBranchBaseRef(draft, workspace.baseCommit);
    useRightPanelStore.getState().open(draft, "diff");
  };
  const mergeLocally = async () => {
    setMerging(true);
    const result = await merge({ environmentId, input: { factoryId: factory.id } });
    setMerging(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`The result was not merged`,
        description: factoryMergeErrorText(squashAtomCommandFailure(result), messages),
      }),
    );
  };
  const createPullRequest = async () => {
    const result = await publish.run({
      actionId: randomUUID(),
      action: "create_pr",
      expectedBranch: branch,
      projectId: factory.projectId,
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Action failed`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
      }),
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void viewChanges()}>
          <FileDiffIcon />
          <T context="open the diff of what a factory made">View changes</T>
        </Button>
        {baseBranch === null || factory.mergedAt !== null ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={!canMerge || merging}
            onClick={() => void mergeLocally()}
          >
            <PullRequestGlyph.merged />
            <T context="merge a git branch into the named one, on this computer">
              Merge into <Var>{baseBranch}</Var>
            </T>
          </Button>
        )}
        {pullRequest !== null ? (
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => openPrLink(event, pullRequest.url)}
          >
            <source.Icon />
            {gt`Open ${select(
              { term },
              { mr: "merge request", cr: "change request", other: "pull request" },
            )} #${{ number: pullRequest.number }}`}
          </Button>
        ) : status?.hasPrimaryRemote === true ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!publish.isAllowed || publish.isPending}
            onClick={() => void createPullRequest()}
          >
            <source.Icon />
            {gt`Create ${select(
              { term },
              { mr: "merge request", cr: "change request", other: "pull request" },
            )}`}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {factory.mergedAt !== null && baseBranch !== null ? (
          <span className="flex items-center gap-1.5">
            <CircleCheckIcon aria-hidden className="size-3.5 text-success-foreground" />
            <T>
              Merged into <Var>{baseBranch}</Var> on this computer.
            </T>
          </span>
        ) : (
          <T>
            The result is on the branch <Var>{<code>{branch}</code>}</Var>. Your own files are
            unchanged.
          </T>
        )}
      </p>
    </div>
  );
}
