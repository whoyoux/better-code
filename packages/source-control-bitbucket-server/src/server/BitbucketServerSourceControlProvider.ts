import { type ChangeRequest, GitRefName, SourceControlProviderError } from "@better-code/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SourceControlHost from "@better-code/source-control-core/server/SourceControlHost";
import * as SourceControlProvider from "@better-code/source-control-core/server/SourceControlProvider";
import type { SourceControlApiDiscoverySpec } from "@better-code/source-control-core/server/discovery";

import { KIND, parseChangeRequestUrl } from "../shared/definition.ts";
import * as BitbucketServerApi from "./BitbucketServerApi.ts";
import { iso, pullRequestUrl, toState } from "./bitbucketServerPullRequests.ts";

const Repository = Schema.Struct({
  links: Schema.optional(
    Schema.Struct({
      clone: Schema.optional(
        Schema.Array(Schema.Struct({ href: Schema.String, name: Schema.String })),
      ),
      self: Schema.optional(Schema.Array(Schema.Struct({ href: Schema.String }))),
    }),
  ),
});
const Branch = Schema.Struct({ displayId: Schema.String });

function toChangeRequest(
  pullRequest: BitbucketServerApi.BitbucketServerPullRequest,
  base: string,
): ChangeRequest {
  const state = toState(pullRequest.state);
  const closedAt = pullRequest.closedDate == null ? null : iso(pullRequest.closedDate);
  return {
    provider: KIND,
    number: pullRequest.id,
    title: pullRequest.title,
    url: pullRequestUrl(pullRequest, base),
    baseRefName: GitRefName.make(pullRequest.toRef.displayId),
    headRefName: GitRefName.make(pullRequest.fromRef.displayId),
    ...(pullRequest.fromRef.latestCommit ? { headSha: pullRequest.fromRef.latestCommit } : {}),
    state,
    ...(pullRequest.draft === true ? { isDraft: true } : {}),
    ...(state === "closed" ? { closedAt } : {}),
    ...(state === "merged" ? { mergedAt: closedAt } : {}),
    updatedAt: DateTime.make(pullRequest.updatedDate),
  };
}

const isApiError = Schema.is(BitbucketServerApi.BitbucketServerApiError);

export const make = Effect.gen(function* () {
  const api = yield* BitbucketServerApi.BitbucketServerApi;
  const host = yield* SourceControlHost.SourceControlHost;
  const fileSystem = yield* FileSystem.FileSystem;

  const fail =
    (operation: string, cwd: string, detail: string) =>
    (cause: BitbucketServerApi.BitbucketServerApiError | unknown) =>
      new SourceControlProviderError({
        provider: KIND,
        operation,
        cwd,
        detail: isApiError(cause) ? cause.detail : detail,
        cause,
      });

  const repositoryPath = (input: {
    readonly cwd: string;
    readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
    readonly reference?: string | undefined;
    readonly repository?: string | undefined;
  }) =>
    (input.repository === undefined
      ? api.repositoryOf(input)
      : Effect.succeed(input.repository)
    ).pipe(
      Effect.flatMap((repository) => BitbucketServerApi.repositoryPath(repository, "repository")),
    );

  const getPullRequest = Effect.fn("BitbucketServerSourceControlProvider.getPullRequest")(
    function* (input: {
      readonly cwd: string;
      readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
      readonly reference: string;
    }) {
      const trimmed = input.reference.trim();
      const link = URL.parse(trimmed);
      const number =
        link === null ? Number(trimmed.replace(/^#/u, "")) : parseChangeRequestUrl(link)?.number;
      if (number === undefined || !Number.isSafeInteger(number) || number <= 0) {
        return yield* new BitbucketServerApi.BitbucketServerApiError({
          operation: "getChangeRequest",
          reason: "not-found",
          detail: "Name the pull request by its number or its Bitbucket Server URL.",
        });
      }
      const [{ base }, repository] = yield* Effect.all([api.site, repositoryPath(input)]);
      const pullRequest = yield* api.json("getChangeRequest", BitbucketServerApi.PullRequest, {
        path: `${repository}/pull-requests/${number}`,
      });
      return { base, pullRequest };
    },
  );

  return SourceControlProvider.SourceControlProvider.of({
    kind: KIND,

    listChangeRequests: Effect.fn("BitbucketServerSourceControlProvider.listChangeRequests")(
      function* (input) {
        const [{ base }, repository] = yield* Effect.all([api.site, repositoryPath(input)]);
        const branch = SourceControlProvider.sourceBranch(input);
        const page = yield* api.json(
          "listChangeRequests",
          BitbucketServerApi.page(BitbucketServerApi.PullRequest),
          {
            path: `${repository}/pull-requests`,
            query: {
              at: `refs/heads/${branch}`,
              direction: "OUTGOING",
              state:
                input.state === "all"
                  ? "ALL"
                  : input.state === "closed"
                    ? "DECLINED"
                    : input.state.toUpperCase(),
              order: "NEWEST",
              limit: input.limit ?? 25,
            },
          },
        );
        return page.values
          .filter((pullRequest) => pullRequest.fromRef.displayId === branch)
          .map((pullRequest) => toChangeRequest(pullRequest, base));
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(fail("listChangeRequests", input.cwd, "Failed to list change requests.")),
        ),
    ),

    getChangeRequest: Effect.fn("BitbucketServerSourceControlProvider.getChangeRequest")(
      function (input) {
        return getPullRequest(input).pipe(
          Effect.map(({ base, pullRequest }) => toChangeRequest(pullRequest, base)),
          Effect.mapError(fail("getChangeRequest", input.cwd, "Failed to get change request.")),
        );
      },
    ),

    createChangeRequest: Effect.fn("BitbucketServerSourceControlProvider.createChangeRequest")(
      function* (input) {
        const repository = yield* repositoryPath(input);
        const description = yield* fileSystem.readFileString(input.bodyFile);
        yield* api.json("createChangeRequest", Schema.Unknown, {
          method: "POST",
          path: `${repository}/pull-requests`,
          body: {
            title: input.title,
            description,
            fromRef: { id: `refs/heads/${SourceControlProvider.sourceBranch(input)}` },
            toRef: { id: `refs/heads/${input.baseRefName}` },
          },
        });
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            fail("createChangeRequest", input.cwd, "Failed to create change request."),
          ),
        ),
    ),

    getRepositoryCloneUrls: Effect.fn(
      "BitbucketServerSourceControlProvider.getRepositoryCloneUrls",
    )(
      function* (input) {
        const path = yield* BitbucketServerApi.repositoryPath(
          input.repository,
          "getRepositoryCloneUrls",
        );
        const repository = yield* api.json("getRepositoryCloneUrls", Repository, { path });
        const clone = repository.links?.clone ?? [];
        const http = clone.find((link) => link.name.toLowerCase() === "http")?.href;
        const ssh = clone.find((link) => link.name.toLowerCase() === "ssh")?.href;
        const page = repository.links?.self?.[0]?.href ?? input.repository;
        return { nameWithOwner: input.repository, url: http ?? page, sshUrl: ssh ?? http ?? page };
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            fail("getRepositoryCloneUrls", input.cwd, "Failed to get repository clone URLs."),
          ),
        ),
    ),

    createRepository: Effect.fn("BitbucketServerSourceControlProvider.createRepository")(
      function (input) {
        return Effect.fail(
          new SourceControlProviderError({
            provider: KIND,
            operation: "createRepository",
            cwd: input.cwd,
            detail: "Create the repository on Bitbucket Server, then add it as a project.",
          }),
        );
      },
    ),

    getDefaultBranch: Effect.fn("BitbucketServerSourceControlProvider.getDefaultBranch")(
      function* (input) {
        const repository = yield* repositoryPath(input);
        // `default-branch` arrived in 7.5; older servers answer the same at `branches/default`.
        const branch = yield* api
          .json("getDefaultBranch", Branch, { path: `${repository}/default-branch` })
          .pipe(
            Effect.catchIf(
              (error) => error.reason === "not-found",
              () =>
                api.json("getDefaultBranch", Branch, { path: `${repository}/branches/default` }),
            ),
          );
        return branch.displayId;
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(fail("getDefaultBranch", input.cwd, "Failed to get default branch.")),
        ),
    ),

    // Every pull request is published as `refs/pull-requests/<n>/from`, forks included.
    checkoutChangeRequest: Effect.fn("BitbucketServerSourceControlProvider.checkoutChangeRequest")(
      function* (input) {
        const { pullRequest } = yield* getPullRequest(input);
        const branch = pullRequest.fromRef.displayId;
        const remote = input.context?.remoteName ?? "origin";
        yield* host.git.execute({
          operation: "checkoutChangeRequest",
          cwd: input.cwd,
          args: [
            "fetch",
            remote,
            `${input.force === true ? "+" : ""}refs/pull-requests/${pullRequest.id}/from:refs/heads/${branch}`,
          ],
        });
        yield* host.git.execute({
          operation: "checkoutChangeRequest",
          cwd: input.cwd,
          args: ["switch", branch],
        });
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            fail("checkoutChangeRequest", input.cwd, "Failed to check out change request."),
          ),
        ),
    ),
  });
});

export const makeDiscovery = Effect.gen(function* () {
  const api = yield* BitbucketServerApi.BitbucketServerApi;
  return {
    type: "api",
    kind: KIND,
    label: "Bitbucket Server",
    installHint:
      "Add your Bitbucket Server address and an HTTP access token in Settings → Source control & issues.",
    probeAuth: api.probeAuth,
  } satisfies SourceControlApiDiscoverySpec;
});
