/** Bitbucket Server's REST shapes as the pull request pages read them. */
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type {
  PullRequestActor,
  PullRequestCheckStatus,
  PullRequestComment,
  PullRequestCommit,
  PullRequestReviewDecision,
  PullRequestReviewThread,
  PullRequestState,
} from "@better-code/contracts";
import type {
  ProviderChangeRequest,
  ProviderCheck,
} from "@better-code/source-control-core/server/PullRequestProvider";

import { repositoryOf } from "../shared/definition.ts";
import {
  User,
  type BitbucketServerParticipant,
  type BitbucketServerPullRequest,
  type BitbucketServerUser,
} from "./BitbucketServerApi.ts";

export const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

/** A service account (a CI user) is the server's nearest thing to a bot. */
export function toActor(user: BitbucketServerUser | null | undefined): PullRequestActor | null {
  const login = user?.name.trim();
  if (!user || !login) return null;
  return {
    ...(user.type === "SERVICE" ? { isBot: true } : {}),
    login,
    name: user.displayName?.trim() || null,
    // Avatars are served only to a signed-in browser, which the client is not.
    avatarUrl: null,
  };
}

const actors = (participants: ReadonlyArray<BitbucketServerParticipant> | undefined) =>
  (participants ?? []).flatMap((participant) => {
    const actor = toActor(participant.user);
    return actor === null ? [] : [actor];
  });

export function toState(state: string): PullRequestState {
  return state === "MERGED" ? "merged" : state === "DECLINED" ? "closed" : "open";
}

export function reviewDecision(
  reviewers: ReadonlyArray<BitbucketServerParticipant> | undefined,
): PullRequestReviewDecision | null {
  const statuses = (reviewers ?? []).map(
    (reviewer) => reviewer.status ?? (reviewer.approved ? "APPROVED" : "UNAPPROVED"),
  );
  if (statuses.length === 0) return null;
  if (statuses.includes("NEEDS_WORK")) return "changes-requested";
  return statuses.includes("APPROVED") ? "approved" : "review-required";
}

export function pullRequestUrl(pullRequest: BitbucketServerPullRequest, base: string): string {
  const own = pullRequest.links?.self?.[0]?.href;
  if (own) return own;
  const repository = pullRequest.toRef.repository;
  return repository === undefined
    ? base
    : `${base}/projects/${repository.project.key}/repos/${repository.slug}/pull-requests/${pullRequest.id}`;
}

export function toChangeRequest(
  pullRequest: BitbucketServerPullRequest,
  base: string,
): ProviderChangeRequest & { readonly headSha?: string } {
  const head = pullRequest.fromRef.repository;
  const target = pullRequest.toRef.repository;
  const headRepository = head === undefined ? null : repositoryOf(head.project.key, head.slug);
  const state = toState(pullRequest.state);
  const closedAt = pullRequest.closedDate == null ? null : iso(pullRequest.closedDate);
  return {
    number: pullRequest.id,
    title: pullRequest.title,
    url: pullRequestUrl(pullRequest, base),
    author: toActor(pullRequest.author.user),
    headBranch: pullRequest.fromRef.displayId,
    ...(pullRequest.fromRef.latestCommit ? { headSha: pullRequest.fromRef.latestCommit } : {}),
    ...(headRepository !== null &&
    target !== undefined &&
    headRepository !== repositoryOf(target.project.key, target.slug)
      ? { headRepositoryNameWithOwner: headRepository }
      : {}),
    baseBranch: pullRequest.toRef.displayId,
    state,
    isDraft: pullRequest.draft === true,
    mergeability: "unknown",
    additions: 0,
    deletions: 0,
    createdAt: iso(pullRequest.createdDate),
    updatedAt: iso(pullRequest.updatedDate),
    closedAt: state === "closed" ? closedAt : null,
    mergedAt: state === "merged" ? closedAt : null,
    reviewRequestLogins: (pullRequest.reviewers ?? []).flatMap((reviewer) =>
      (reviewer.status ?? "UNAPPROVED") === "UNAPPROVED" && !reviewer.approved
        ? [reviewer.user.name]
        : [],
    ),
    labels: [],
    reviewDecision: reviewDecision(pullRequest.reviewers),
  };
}

export const reviewersOf = (pullRequest: BitbucketServerPullRequest) =>
  actors(pullRequest.reviewers);

interface Comment {
  readonly id: number;
  readonly text: string;
  readonly author?: BitbucketServerUser | null | undefined;
  readonly createdDate: number;
  readonly updatedDate?: number | null | undefined;
  readonly state?: string | null | undefined;
  readonly threadResolved?: boolean | null | undefined;
  readonly comments?: ReadonlyArray<Comment> | undefined;
}

const CommentSchema: Schema.Codec<Comment> = Schema.Struct({
  id: Schema.Number,
  text: Schema.String,
  author: Schema.optional(Schema.NullOr(User)),
  createdDate: Schema.Number,
  updatedDate: Schema.optional(Schema.NullOr(Schema.Number)),
  state: Schema.optional(Schema.NullOr(Schema.String)),
  threadResolved: Schema.optional(Schema.NullOr(Schema.Boolean)),
  comments: Schema.optional(
    Schema.Array(Schema.suspend((): Schema.Codec<Comment> => CommentSchema)),
  ),
});

export const Activity = Schema.Struct({
  id: Schema.Number,
  createdDate: Schema.Number,
  user: User,
  action: Schema.String,
  comment: Schema.optional(CommentSchema),
  commentAnchor: Schema.optional(
    Schema.Struct({
      path: Schema.String,
      line: Schema.optional(Schema.NullOr(Schema.Number)),
      lineType: Schema.optional(Schema.NullOr(Schema.String)),
      fileType: Schema.optional(Schema.NullOr(Schema.String)),
      orphaned: Schema.optional(Schema.NullOr(Schema.Boolean)),
    }),
  ),
});
export type BitbucketServerActivity = typeof Activity.Type;

const edited = (comment: Comment) =>
  comment.updatedDate != null && comment.updatedDate !== comment.createdDate
    ? { editedAt: iso(comment.updatedDate) }
    : {};

/** A comment and its replies, oldest first, as one flat run. */
function flatten(comment: Comment): Comment[] {
  return [comment, ...(comment.comments ?? []).flatMap(flatten)].toSorted(
    (left, right) => left.createdDate - right.createdDate,
  );
}

const REVIEW_STATES: Readonly<Record<string, string>> = {
  APPROVED: "APPROVED",
  REVIEWED: "CHANGES_REQUESTED",
  UNAPPROVED: "DISMISSED",
};

/**
 * Comments without an anchor, and approvals and reviews, as the conversation; anchored comments as
 * review threads on their line. Replies sit under the comment they answer.
 */
export function toActivity(activities: ReadonlyArray<BitbucketServerActivity>, pageUrl: string) {
  const comments: PullRequestComment[] = [];
  const threads: PullRequestReviewThread[] = [];
  for (const activity of activities) {
    const review = REVIEW_STATES[activity.action];
    if (review !== undefined) {
      comments.push({
        id: `activity-${activity.id}`,
        kind: "review",
        author: toActor(activity.user),
        body: "",
        createdAt: iso(activity.createdDate),
        url: null,
        path: null,
        reviewState: review,
      });
      continue;
    }
    if (activity.action !== "COMMENTED" || activity.comment === undefined) continue;
    const anchor = activity.commentAnchor;
    const run = flatten(activity.comment);
    if (anchor === undefined) {
      for (const comment of run) {
        comments.push({
          id: String(comment.id),
          kind: "issue-comment",
          author: toActor(comment.author),
          body: comment.text,
          createdAt: iso(comment.createdDate),
          ...edited(comment),
          url: `${pageUrl}/overview?commentId=${comment.id}`,
          path: null,
          reviewState: null,
        });
      }
      continue;
    }
    const line = anchor.line != null && anchor.line > 0 ? anchor.line : null;
    threads.push({
      id: String(activity.comment.id),
      path: anchor.path,
      line,
      side: anchor.fileType === "FROM" || anchor.lineType === "REMOVED" ? "left" : "right",
      isResolved: activity.comment.threadResolved === true || activity.comment.state === "RESOLVED",
      isOutdated: anchor.orphaned === true,
      comments: run.map((comment) => ({
        id: String(comment.id),
        author: toActor(comment.author),
        body: comment.text,
        createdAt: iso(comment.createdDate),
        ...edited(comment),
        url: `${pageUrl}/overview?commentId=${comment.id}`,
      })),
    });
  }
  comments.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  return { comments, threads };
}

export const Commit = Schema.Struct({
  id: Schema.String,
  message: Schema.String,
  authorTimestamp: Schema.Number,
  author: Schema.optional(User),
});

export function toCommit(commit: typeof Commit.Type): PullRequestCommit {
  const author = toActor(commit.author);
  return {
    oid: commit.id,
    messageHeadline: commit.message.split("\n", 1)[0] ?? "",
    committedDate: iso(commit.authorTimestamp),
    ...(author === null ? {} : { authors: [author] }),
  };
}

export const BuildStatus = Schema.Struct({
  state: Schema.String,
  key: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.NullOr(Schema.String)),
});

const CHECK_STATUS: Readonly<Record<string, PullRequestCheckStatus>> = {
  SUCCESSFUL: "success",
  FAILED: "failure",
  INPROGRESS: "pending",
  CANCELLED: "skipped",
  UNKNOWN: "neutral",
};

export function toCheck(status: typeof BuildStatus.Type): ProviderCheck {
  return {
    name: status.name?.trim() || status.key,
    status: CHECK_STATUS[status.state] ?? "neutral",
    description: status.description ?? null,
    url: status.url ?? null,
  };
}

const Line = Schema.Struct({ line: Schema.String });
export const Diff = Schema.Struct({
  diffs: Schema.Array(
    Schema.Struct({
      source: Schema.optional(Schema.NullOr(Schema.Struct({ toString: Schema.String }))),
      destination: Schema.optional(Schema.NullOr(Schema.Struct({ toString: Schema.String }))),
      binary: Schema.optional(Schema.Boolean),
      truncated: Schema.optional(Schema.Boolean),
      hunks: Schema.optional(
        Schema.Array(
          Schema.Struct({
            sourceLine: Schema.Number,
            sourceSpan: Schema.Number,
            destinationLine: Schema.Number,
            destinationSpan: Schema.Number,
            truncated: Schema.optional(Schema.Boolean),
            segments: Schema.Array(
              Schema.Struct({ type: Schema.String, lines: Schema.Array(Line) }),
            ),
          }),
        ),
      ),
    }),
  ),
  truncated: Schema.optional(Schema.Boolean),
});

const MARK: Readonly<Record<string, string>> = { ADDED: "+", REMOVED: "-", CONTEXT: " " };

/** The server's structured diff as the unified patch the diff view reads. */
export function toPatch(diff: typeof Diff.Type) {
  const out: string[] = [];
  let additions = 0;
  let deletions = 0;
  let truncated = diff.truncated === true;
  for (const file of diff.diffs) {
    const source = file.source?.toString ?? null;
    const destination = file.destination?.toString ?? null;
    const oldPath = source ?? destination ?? "";
    const newPath = destination ?? source ?? "";
    out.push(`diff --git a/${oldPath} b/${newPath}`);
    if (source === null) out.push("new file mode 100644");
    if (destination === null) out.push("deleted file mode 100644");
    if (source !== null && destination !== null && source !== destination) {
      out.push(`rename from ${source}`, `rename to ${destination}`);
    }
    if (file.binary === true) {
      out.push(
        `Binary files ${source === null ? "/dev/null" : `a/${source}`} and ${destination === null ? "/dev/null" : `b/${destination}`} differ`,
      );
      continue;
    }
    const hunks = file.hunks ?? [];
    if (hunks.length === 0) continue;
    out.push(
      `--- ${source === null ? "/dev/null" : `a/${source}`}`,
      `+++ ${destination === null ? "/dev/null" : `b/${destination}`}`,
    );
    for (const hunk of hunks) {
      out.push(
        `@@ -${hunk.sourceLine},${hunk.sourceSpan} +${hunk.destinationLine},${hunk.destinationSpan} @@`,
      );
      for (const segment of hunk.segments) {
        const mark = MARK[segment.type] ?? " ";
        for (const { line } of segment.lines) {
          out.push(`${mark}${line}`);
          if (mark === "+") additions += 1;
          if (mark === "-") deletions += 1;
        }
      }
      truncated ||= hunk.truncated === true;
    }
    truncated ||= file.truncated === true;
  }
  return {
    patch: out.length === 0 ? "" : `${out.join("\n")}\n`,
    truncated,
    additions,
    deletions,
    changedFiles: diff.diffs.length,
  };
}
