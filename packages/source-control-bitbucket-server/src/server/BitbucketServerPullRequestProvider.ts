import {
  resolvePullRequestAuthorFilter,
  type PullRequestCapabilities,
  type PullRequestMergeMethod,
  type PullRequestReviewCommentDraft,
  type PullRequestViewerPermissions,
} from "@better-code/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { rollupCheckStatuses } from "@better-code/source-control-core/server/pullRequestChecks";
import {
  PullRequestProviderError,
  type ProviderChangeRequestDetail,
  type PullRequestProviderApi,
} from "@better-code/source-control-core/server/PullRequestProvider";

import { definition, KIND } from "../shared/definition.ts";
import * as BitbucketServerApi from "./BitbucketServerApi.ts";
import {
  Activity,
  BuildStatus,
  Commit,
  Diff,
  pullRequestUrl,
  reviewersOf,
  toActivity,
  toChangeRequest,
  toCheck,
  toCommit,
  toPatch,
} from "./bitbucketServerPullRequests.ts";

const CAPABILITIES: PullRequestCapabilities = {
  diff: true,
  comment: true,
  actions: [...definition.changeRequestActions],
  mergeMethods: ["merge", "squash", "rebase"],
  search: true,
  reactions: false,
  mentions: false,
  referenceSigils: [],
  review: {
    inlineComment: true,
    reply: true,
    resolve: false,
    verdicts: ["comment", "approve", "request-changes"],
  },
  reviewers: { request: false, listCandidates: false, searchCandidates: false },
};

const PERMISSIONS: PullRequestViewerPermissions = {
  actions: CAPABILITIES.actions,
  comment: true,
  resolve: false,
  verdicts: CAPABILITIES.review.verdicts,
  requestReviewers: false,
};

const STATES = { all: "ALL", open: "OPEN", closed: "DECLINED", merged: "MERGED" } as const;
/** Bitbucket Server's merge strategy ids; a repository may allow only some of them. */
const STRATEGIES: Readonly<Record<PullRequestMergeMethod, string | undefined>> = {
  merge: "no-ff",
  squash: "squash",
  rebase: "rebase-no-ff",
  "fast-forward": "ff-only",
};
const PAGE_LIMIT = 100;
const ACTIVITY_LIMIT = 500;

const Merge = Schema.Struct({
  canMerge: Schema.Boolean,
  conflicted: Schema.optional(Schema.Boolean),
});

/** Where a review comment sits: the line on the side of the diff it was written on. */
function anchorOf(draft: PullRequestReviewCommentDraft) {
  const position = draft.position;
  switch (position.kind) {
    case "added":
      return { line: position.newLine, lineType: "ADDED", fileType: "TO" };
    case "deleted":
      return { line: position.oldLine, lineType: "REMOVED", fileType: "FROM" };
    case "context":
      return { line: position.newLine, lineType: "CONTEXT", fileType: "TO" };
  }
}

const unsupported = (operation: string, detail: string) =>
  Effect.fail(
    new PullRequestProviderError({ provider: KIND, operation, reason: "failed", detail }),
  );

export const make = Effect.gen(function* () {
  const api = yield* BitbucketServerApi.BitbucketServerApi;

  const fail = (operation: string) => (error: BitbucketServerApi.BitbucketServerApiError) =>
    new PullRequestProviderError({
      provider: KIND,
      operation,
      reason: error.reason,
      detail: error.detail,
      ...(error.retryAt === undefined ? {} : { retryAt: error.retryAt }),
      cause: error,
    });

  /** The PR's REST path, refused when the checkout's host is not the configured server. */
  const pullPath = Effect.fn("BitbucketServerPullRequestProvider.pullPath")(function* (
    operation: string,
    input: { readonly host: string; readonly repository: string; readonly number?: number },
  ) {
    const site = yield* api.site;
    if (input.host.toLowerCase() !== site.host) {
      return yield* new BitbucketServerApi.BitbucketServerApiError({
        operation,
        reason: "unauthenticated",
        detail: `Settings name ${site.host} as the Bitbucket Server, not ${input.host}.`,
      });
    }
    const repository = yield* BitbucketServerApi.repositoryPath(input.repository, operation);
    return {
      site,
      repository,
      pull:
        input.number === undefined
          ? `${repository}/pull-requests`
          : `${repository}/pull-requests/${input.number}`,
    };
  });

  const getPullRequest = (
    operation: string,
    input: { readonly host: string; readonly repository: string; readonly number: number },
  ) =>
    pullPath(operation, input).pipe(
      Effect.flatMap((paths) =>
        api
          .json(operation, BitbucketServerApi.PullRequest, { path: paths.pull })
          .pipe(Effect.map((pullRequest) => ({ ...paths, pullRequest }))),
      ),
    );

  const checksOf = (operation: string, sha: string | null | undefined) =>
    sha
      ? api
          .json(operation, BitbucketServerApi.page(BuildStatus), {
            path: `/rest/build-status/1.0/commits/${encodeURIComponent(sha)}`,
          })
          .pipe(
            Effect.map((statuses) => statuses.values.map(toCheck)),
            // A server without build status, or a refused read, leaves the last known checks.
            Effect.orElseSucceed(() => null),
          )
      : Effect.succeed(null);

  const provider: PullRequestProviderApi = {
    kind: KIND,
    capabilities: CAPABILITIES,
    unavailableRequirement: {
      missing:
        "Bitbucket Server needs its address and an HTTP access token. Add them in Settings → Source control & issues.",
      unauthenticated:
        "Bitbucket Server rejected the access token. Check it in Settings → Source control & issues.",
    },

    getViewer: () =>
      api.viewer.pipe(
        Effect.map((user) => user.name),
        Effect.mapError(fail("getViewer")),
      ),

    listChangeRequests: Effect.fn("BitbucketServerPullRequestProvider.listChangeRequests")(
      function* (input) {
        const { site, pull } = yield* pullPath("listChangeRequests", input);
        const start = /^\d+$/u.test(input.cursor?.resumeAfter ?? "")
          ? Number(input.cursor?.resumeAfter)
          : 0;
        const roles: Array<readonly [string, string]> = [
          ...(input.involvement === "authored" ? [["AUTHOR", input.viewer] as const] : []),
          ...(input.involvement === "reviewing" ? [["REVIEWER", input.viewer] as const] : []),
          ...(input.filters?.author === undefined
            ? []
            : [
                [
                  "AUTHOR",
                  resolvePullRequestAuthorFilter(input.filters.author, input.viewer),
                ] as const,
              ]),
        ];
        const page = yield* api.json(
          "listChangeRequests",
          BitbucketServerApi.page(BitbucketServerApi.PullRequest),
          {
            path: pull,
            query: {
              state: STATES[input.state],
              order: "NEWEST",
              start,
              limit: Math.min(Math.max(input.limit, 1), PAGE_LIMIT),
              ...(input.query?.trim() ? { filterText: input.query.trim() } : {}),
              ...Object.fromEntries(
                roles.flatMap(([role, username], index) => [
                  [`role.${index + 1}`, role],
                  [`username.${index + 1}`, username],
                ]),
              ),
            },
          },
        );
        const draft = input.filters?.draft;
        const items = page.values
          .map((pullRequest) => toChangeRequest(pullRequest, site.base))
          .filter((item) => draft === undefined || item.isDraft === (draft === "only"));
        const next =
          page.isLastPage === false && page.nextPageStart != null ? page.nextPageStart : null;
        return {
          items,
          truncated: next !== null,
          continues: next !== null,
          ...(next === null ? {} : { resumeAfter: String(next) }),
        };
      },
      (effect) => effect.pipe(Effect.mapError(fail("listChangeRequests"))),
    ),

    getChangeRequestPreview: (input) =>
      getPullRequest("getChangeRequestPreview", input).pipe(
        Effect.map(({ site, pullRequest }) => {
          const summary = toChangeRequest(pullRequest, site.base);
          return {
            number: summary.number,
            title: summary.title,
            url: summary.url,
            author: summary.author,
            state: summary.state,
            isDraft: summary.isDraft,
            createdAt: summary.createdAt,
          };
        }),
        Effect.mapError(fail("getChangeRequestPreview")),
      ),

    getChangeRequestChecks: (input) =>
      getPullRequest("getChangeRequestChecks", input).pipe(
        Effect.flatMap(({ site, pullRequest }) =>
          checksOf("getChangeRequestChecks", pullRequest.fromRef.latestCommit).pipe(
            Effect.map((checks) => ({
              state: toChangeRequest(pullRequest, site.base).state,
              checks: checks ?? [],
            })),
          ),
        ),
        Effect.mapError(fail("getChangeRequestChecks")),
      ),

    getChangeRequest: Effect.fn("BitbucketServerPullRequestProvider.getChangeRequest")(
      function* (input) {
        const { site, pull, pullRequest } = yield* getPullRequest("getChangeRequest", input);
        const [diff, merge, checks] = yield* Effect.all(
          [
            // Without context the diff is only its changed lines, which is what the counts need.
            api
              .json("getChangeRequest", Diff, { path: `${pull}/diff`, query: { contextLines: 0 } })
              .pipe(
                Effect.map(toPatch),
                Effect.orElseSucceed(() => null),
              ),
            pullRequest.state === "OPEN"
              ? api
                  .json("getChangeRequest", Merge, { path: `${pull}/merge` })
                  .pipe(Effect.orElseSucceed(() => null))
              : Effect.succeed(null),
            checksOf("getChangeRequest", pullRequest.fromRef.latestCommit),
          ],
          { concurrency: 3 },
        );
        const summary = toChangeRequest(pullRequest, site.base);
        return {
          ...summary,
          mergeability:
            merge === null
              ? "unknown"
              : merge.conflicted === true
                ? "conflicting"
                : merge.canMerge
                  ? "mergeable"
                  : "unknown",
          additions: diff?.additions ?? 0,
          deletions: diff?.deletions ?? 0,
          changedFiles: diff?.changedFiles ?? 0,
          body: pullRequest.description ?? "",
          mergedAt: summary.mergedAt ?? null,
          closedAt: summary.closedAt ?? null,
          reviewers: reviewersOf(pullRequest),
          checks: checks ?? [],
          ...(checks === null || checks.length === 0
            ? {}
            : { checksState: rollupCheckStatuses(checks.map((check) => check.status)) }),
          // The repository decides which strategies it allows; a refused one fails at merge.
          mergeCapabilities: { merge: true, squash: true, rebase: true, "fast-forward": true },
          viewerPermissions: PERMISSIONS,
        } satisfies ProviderChangeRequestDetail;
      },
      (effect) => effect.pipe(Effect.mapError(fail("getChangeRequest"))),
    ),

    getChangeRequestActivity: Effect.fn(
      "BitbucketServerPullRequestProvider.getChangeRequestActivity",
    )(
      function* (input) {
        const { site, pull, pullRequest } = yield* getPullRequest(
          "getChangeRequestActivity",
          input,
        );
        const [activities, commits] = yield* Effect.all(
          [
            api.json("getChangeRequestActivity", BitbucketServerApi.page(Activity), {
              path: `${pull}/activities`,
              query: { limit: ACTIVITY_LIMIT },
            }),
            api
              .json("getChangeRequestActivity", BitbucketServerApi.page(Commit), {
                path: `${pull}/commits`,
                query: { limit: PAGE_LIMIT },
              })
              .pipe(Effect.orElseSucceed(() => ({ values: [] }))),
          ],
          { concurrency: 2 },
        );
        const { comments, threads } = toActivity(
          activities.values.toReversed(),
          pullRequestUrl(pullRequest, site.base),
        );
        return {
          comments,
          commentCount: comments.length,
          commentsTruncated: activities.isLastPage === false,
          reviewThreads: threads,
          commits: commits.values.map(toCommit).toReversed(),
        };
      },
      (effect) => effect.pipe(Effect.mapError(fail("getChangeRequestActivity"))),
    ),

    getViewerPermissions: () => Effect.succeed(PERMISSIONS),

    getDiff: Effect.fn("BitbucketServerPullRequestProvider.getDiff")(
      function* (input) {
        const { repository, pull } = yield* pullPath("getDiff", input);
        const path =
          input.commit === undefined
            ? `${pull}/diff`
            : `${repository}/commits/${encodeURIComponent(input.commit)}/diff`;
        const diff = yield* api.json("getDiff", Diff, {
          path:
            input.path === undefined
              ? path
              : `${path}/${input.path.split("/").map(encodeURIComponent).join("/")}`,
          query: { contextLines: 3 },
        });
        const { patch, truncated } = toPatch(diff);
        return { patch, truncated, nextCursor: null };
      },
      (effect) => effect.pipe(Effect.mapError(fail("getDiff"))),
    ),

    listReviewerCandidates: () => Effect.succeed({ candidates: [], truncated: false }),

    setReaction: () => unsupported("setReaction", "Bitbucket Server has no reactions."),

    // Resolving a thread needs the comment's version and Data Center 7.7 or newer; do it there.
    setThreadResolution: () =>
      unsupported("setThreadResolution", "Resolve this thread on Bitbucket Server."),

    setReviewerRequest: () =>
      unsupported("setReviewerRequest", "Add reviewers on Bitbucket Server."),

    runAction: Effect.fn("BitbucketServerPullRequestProvider.runAction")(
      function* (input) {
        const { site, pull, pullRequest } = yield* getPullRequest("runAction", input);
        const version = { version: pullRequest.version };
        const done = (path: string, body?: unknown) =>
          api
            .json("runAction", BitbucketServerApi.PullRequest, {
              method: "POST",
              path,
              query: version,
              ...(body === undefined ? {} : { body }),
            })
            .pipe(Effect.map((updated) => toChangeRequest(updated, site.base)));
        switch (input.action) {
          case "merge": {
            const strategy =
              input.mergeMethod === undefined ? undefined : STRATEGIES[input.mergeMethod];
            return yield* done(
              `${pull}/merge`,
              strategy === undefined ? {} : { strategyId: strategy },
            );
          }
          case "close":
            return yield* done(`${pull}/decline`, {});
          case "reopen":
            return yield* done(`${pull}/reopen`, {});
          default:
            return yield* new BitbucketServerApi.BitbucketServerApiError({
              operation: "runAction",
              reason: "failed",
              detail: `Bitbucket Server cannot ${input.action} a pull request from here.`,
            });
        }
      },
      (effect) => effect.pipe(Effect.mapError(fail("runAction"))),
    ),

    comment: (input) =>
      pullPath("comment", input).pipe(
        Effect.flatMap(({ pull }) =>
          api.json("comment", Schema.Unknown, {
            method: "POST",
            path: `${pull}/comments`,
            body: { text: input.body },
          }),
        ),
        Effect.asVoid,
        Effect.mapError(fail("comment")),
      ),

    replyToThread: (input) =>
      pullPath("replyToThread", input).pipe(
        Effect.flatMap(({ pull }) =>
          api.json("replyToThread", Schema.Unknown, {
            method: "POST",
            path: `${pull}/comments`,
            body: { text: input.body, parent: { id: Number(input.threadId) } },
          }),
        ),
        Effect.asVoid,
        Effect.mapError(fail("replyToThread")),
      ),

    submitReview: Effect.fn("BitbucketServerPullRequestProvider.submitReview")(
      function* (input) {
        const { pull } = yield* pullPath("submitReview", input);
        yield* Effect.forEach(
          input.comments,
          (draft) =>
            api.json("submitReview", Schema.Unknown, {
              method: "POST",
              path: `${pull}/comments`,
              body: {
                text: draft.body,
                anchor: { path: draft.path, diffType: "EFFECTIVE", ...anchorOf(draft) },
              },
            }),
          { discard: true },
        );
        if (input.body.trim().length > 0) {
          yield* api.json("submitReview", Schema.Unknown, {
            method: "POST",
            path: `${pull}/comments`,
            body: { text: input.body },
          });
        }
        if (input.verdict === "comment") return;
        const me = yield* api.viewer;
        yield* api.json("submitReview", Schema.Unknown, {
          method: "PUT",
          path: `${pull}/participants/${encodeURIComponent(me.slug ?? me.name)}`,
          body: {
            user: { name: me.name },
            status: input.verdict === "approve" ? "APPROVED" : "NEEDS_WORK",
          },
        });
      },
      (effect) => effect.pipe(Effect.mapError(fail("submitReview"))),
    ),
  };

  return provider;
});
