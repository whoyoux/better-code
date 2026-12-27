import {
  type Factory,
  type FactoryId,
  FactoryMergeError,
  type FactoryMergeProblem,
  type FactoryWorkspace,
  type GitCommandError,
  type ProjectId,
  type ServerSettingsError,
} from "@better-code/contracts";
import * as HostProcess from "@better-code/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { resolveWorktreesDirectory } from "../worktreesDirectory.ts";

export class FactoryProjectMissingError extends Schema.TaggedError<FactoryProjectMissingError>()(
  "FactoryProjectMissingError",
  { projectId: Schema.String },
) {
  override get message(): string {
    return `Project ${this.projectId} was not found.`;
  }
}

type CheckoutError =
  | GitCommandError
  | FactoryProjectMissingError
  | ProjectService.ProjectServiceError
  | ServerSettingsError;

export type Merged = { readonly commitSha: string } | { readonly conflict: string };

/** The factory's branch and what goes in and out of it. */
export class FactoryCheckouts extends Context.Service<
  FactoryCheckouts,
  {
    /** Names the workspace without making anything, so it can be stored first. */
    readonly plan: (
      factory: Factory,
      /** The orchestrator's checkout, whose commit the plan was made on. */
      cwd: string | null,
    ) => Effect.Effect<FactoryWorkspace, CheckoutError>;
    /** Makes the branch and its checkout, or whichever of them is missing. */
    readonly ensure: (
      projectId: ProjectId,
      workspace: FactoryWorkspace,
    ) => Effect.Effect<void, CheckoutError>;
    /** Commits everything in a task's checkout and merges the factory branch into it. */
    readonly save: (input: {
      readonly cwd: string;
      readonly workspace: FactoryWorkspace;
      readonly subject: string;
    }) => Effect.Effect<Merged, GitCommandError>;
    /** Throws away what a tester or a reviewer left behind. */
    readonly reset: (
      input: GitVcsDriver.GitResetCheckoutInput,
    ) => Effect.Effect<void, GitCommandError>;
    /** Merges a task's work into the factory branch. */
    readonly land: (input: {
      readonly workspace: FactoryWorkspace;
      readonly commitSha: string;
      readonly subject: string;
    }) => Effect.Effect<Merged, GitCommandError>;
    /** Merges the factory branch into the user's own checkout and names it, or leaves it as it was. */
    readonly deliver: (
      factory: Factory,
      /** The orchestrator's checkout, as for `plan`. */
      cwd: string | null,
    ) => Effect.Effect<string, FactoryMergeError>;
    readonly exists: (cwd: string) => Effect.Effect<boolean>;
    /** Whether there is a commit to start a factory from. */
    readonly hasCommit: (projectId: ProjectId, cwd: string | null) => Effect.Effect<boolean>;
  }
>()("better-code/factory/FactoryCheckouts") {}

const slug = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 32)
    .replace(/^-|-$/g, "");

const branchName = (title: string, id: FactoryId) =>
  `factory/${[slug(title), id.slice(0, 8)].filter((part) => part !== "").join("-")}`;

const conflictNote = (files: ReadonlyArray<string>) =>
  `Conflicting files:\n${files.map((file) => `- ${file}`).join("\n")}`;

const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { worktreesDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const exists = (target: string) =>
    fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));

  const rootOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return yield* new FactoryProjectMissingError({ projectId });
    return project.value.workspaceRoot;
  });

  /** Where the user works: what the factory starts from and, in the end, goes back to. */
  const homeOf = Effect.fnUntraced(function* (projectId: ProjectId, cwd: string | null) {
    return cwd !== null && (yield* exists(cwd)) ? cwd : yield* rootOf(projectId);
  });

  // The project's hooks are for people's commits; a task's checkout may not even have them set up.
  const withoutHooks = Effect.provideService(GitVcsDriver.RepositoryHooks, { _tag: "none" });

  return FactoryCheckouts.of({
    exists,
    hasCommit: Effect.fn("FactoryCheckouts.hasCommit")(
      function* (projectId, cwd) {
        yield* git.resolveCommit({ cwd: yield* homeOf(projectId, cwd), revision: "HEAD" });
        return true;
      },
      Effect.orElseSucceed(() => false),
    ),
    plan: Effect.fn("FactoryCheckouts.plan")(function* (factory, cwd) {
      const from = yield* homeOf(factory.projectId, cwd);
      const { commitSha } = yield* git.resolveCommit({ cwd: from, revision: "HEAD" });
      const { worktreesDirectory } = yield* settings.getSettings;
      const directory =
        resolveWorktreesDirectory(worktreesDirectory, worktreesDir, path, home) ?? worktreesDir;
      return {
        branch: branchName(factory.title, factory.id),
        worktreePath: path.join(directory, "factories", factory.id),
        baseBranch: yield* git.readCurrentBranch(from),
        baseCommit: commitSha,
        headCommit: commitSha,
      };
    }),
    ensure: Effect.fn("FactoryCheckouts.ensure")(function* (projectId, workspace) {
      if (yield* exists(workspace.worktreePath)) return;
      const cwd = yield* rootOf(projectId);
      if (!(yield* git.listLocalBranchNames(cwd)).includes(workspace.branch)) {
        yield* git.createBranch({
          cwd,
          branch: workspace.branch,
          startPoint: workspace.headCommit,
          baseBranch: workspace.baseBranch,
        });
      }
      // Git still knows a checkout whose folder was deleted, and would refuse to make it again.
      yield* git.pruneWorktrees({ cwd });
      yield* git.createWorktree({ cwd, refName: workspace.branch, path: workspace.worktreePath });
    }, withoutHooks),
    save: Effect.fn("FactoryCheckouts.save")(function* ({ cwd, workspace, subject }) {
      const unresolved = yield* git.listUnresolvedConflicts(cwd);
      if (unresolved.length > 0) return { conflict: conflictNote(unresolved) };
      yield* git
        .commit(cwd, subject, "", { stage: {} })
        .pipe(Effect.catchTags({ GitNothingToCommitError: () => Effect.void }));
      const { commitSha, conflictedPaths } = yield* git.mergeRef({
        cwd,
        ref: workspace.branch,
        message: `Merge ${workspace.branch}`,
        onConflict: "leave",
      });
      return conflictedPaths.length === 0
        ? { commitSha }
        : { conflict: conflictNote(conflictedPaths) };
    }, withoutHooks),
    reset: Effect.fn("FactoryCheckouts.reset")(function* (input) {
      yield* git.resetCheckout(input);
    }, withoutHooks),
    land: Effect.fn("FactoryCheckouts.land")(function* ({ workspace, commitSha, subject }) {
      const merged = yield* git.mergeRef({
        cwd: workspace.worktreePath,
        ref: commitSha,
        message: subject,
        onConflict: "abort",
        alwaysCommit: true,
      });
      return merged.conflictedPaths.length === 0
        ? { commitSha: merged.commitSha }
        : { conflict: conflictNote(merged.conflictedPaths) };
    }, withoutHooks),
    deliver: Effect.fn("FactoryCheckouts.deliver")(function* (factory, cwd) {
      const { workspace } = factory;
      const refuse = (problem: FactoryMergeProblem, files: ReadonlyArray<string> = []) =>
        new FactoryMergeError({ problem, branch: workspace?.baseBranch ?? null, files });
      if (workspace === null || workspace.headCommit === workspace.baseCommit) {
        return yield* refuse("nothing_to_merge");
      }
      if (workspace.baseBranch === null) return yield* refuse("no_base_branch");
      const { home, branch } = yield* Effect.gen(function* () {
        const home = yield* homeOf(factory.projectId, cwd);
        return { home, branch: yield* git.readCurrentBranch(home) };
      }).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("Could not read where a factory goes back to", { error }),
        ),
        Effect.mapError(() => refuse("unreadable")),
      );
      if (branch !== workspace.baseBranch) return yield* refuse("other_branch");
      // Undoing our own merge would throw away the one the user has not finished.
      if (yield* Effect.isSuccess(git.resolveCommit({ cwd: home, revision: "MERGE_HEAD" }))) {
        return yield* refuse("merge_in_progress");
      }
      const { conflictedPaths } = yield* git
        .mergeRef({
          cwd: home,
          ref: workspace.branch,
          message: `Merge ${workspace.branch}`,
          onConflict: "abort",
          alwaysCommit: true,
        })
        .pipe(Effect.catchTags({ GitCommandError: () => refuse("refused") }));
      if (conflictedPaths.length > 0) return yield* refuse("conflict", conflictedPaths);
      return home;
    }, withoutHooks),
  });
});

export const layer = Layer.effect(FactoryCheckouts, make);
