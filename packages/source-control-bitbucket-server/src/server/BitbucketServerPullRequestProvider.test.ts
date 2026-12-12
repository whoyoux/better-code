import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS } from "@better-code/contracts";
import * as TestSourceControlHost from "@better-code/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as BitbucketServerApi from "./BitbucketServerApi.ts";
import * as BitbucketServerPullRequestProvider from "./BitbucketServerPullRequestProvider.ts";

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

const REPO = "/bitbucket/rest/api/1.0/projects/ENG/repos/web";
const user = (name: string, displayName: string) => ({ name, slug: name, displayName });
const JORDAN = user("jordan", "Jordan");
const TESS = user("tess", "Tess");

const pullRequest = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  version: 3,
  title: `Change ${id}`,
  description: "Why it matters",
  state: "OPEN",
  createdDate: Date.UTC(2026, 6, 1),
  updatedDate: Date.UTC(2026, 6, 2),
  fromRef: {
    id: "refs/heads/feat/login",
    displayId: "feat/login",
    latestCommit: "a".repeat(40),
    repository: { slug: "web", project: { key: "ENG" } },
  },
  toRef: {
    id: "refs/heads/main",
    displayId: "main",
    repository: { slug: "web", project: { key: "ENG" } },
  },
  author: { user: JORDAN },
  reviewers: [{ user: TESS, status: "NEEDS_WORK" }],
  links: {
    self: [{ href: `https://git.acme.test/bitbucket/projects/ENG/repos/web/pull-requests/${id}` }],
  },
  ...extra,
});

function fakeServer(
  answers: Record<string, (seen: Seen) => unknown>,
  hostSettings: Record<string, unknown> = {
    serverUrl: "https://git.acme.test/bitbucket/dashboard",
    accessToken: "pat_secret",
  },
) {
  const requests: Seen[] = [];
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const url = new URL(request.url);
        for (const [key, value] of request.urlParams.params) {
          if (typeof value === "string") url.searchParams.append(key, value);
        }
        const body = request.body;
        const seen: Seen = {
          method: request.method,
          path: url.pathname,
          query: url.searchParams,
          authorization: request.headers.authorization,
          body: body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(body.body)) : null,
        };
        requests.push(seen);
        const answer = answers[`${seen.method} ${seen.path}`];
        const answered = answer?.(seen);
        const response =
          answered instanceof Response
            ? answered
            : answer === undefined
              ? Response.json(
                  { errors: [{ message: `No answer for ${seen.path}` }] },
                  { status: 404 },
                )
              : Response.json(answered);
        return HttpClientResponse.fromWeb(request, response);
      }),
    ),
  );
  const host = TestSourceControlHost.layer({
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      sourceControlHosts: { "bitbucket-server": hostSettings },
    },
  });
  const provider = BitbucketServerPullRequestProvider.make.pipe(
    Effect.provide(BitbucketServerApi.layer.pipe(Layer.provide(Layer.merge(http, host)))),
  );
  return { provider, requests };
}

const target = { cwd: "/w/web", host: "git.acme.test", repository: "eng/web" };

describe("BitbucketServerPullRequestProvider", () => {
  it.effect("lists a repository's pull requests by offset, for the viewer's role", () =>
    Effect.gen(function* () {
      const { provider, requests } = fakeServer({
        [`GET ${REPO}/pull-requests`]: () => ({
          values: [pullRequest(7), pullRequest(8, { draft: true })],
          isLastPage: false,
          nextPageStart: 50,
        }),
      });
      const api = yield* provider;
      const page = yield* api.listChangeRequests({
        ...target,
        state: "open",
        involvement: "reviewing",
        viewer: "jordan",
        limit: 25,
        query: "login",
        cursor: { updatedBefore: "2026-07-02T00:00:00.000Z", delivered: 25, resumeAfter: "25" },
        filters: { draft: "hide" },
      });
      const query = requests[0]!.query;
      expect(requests[0]!.authorization).toBe("Bearer pat_secret");
      expect(Object.fromEntries(query)).toMatchObject({
        state: "OPEN",
        start: "25",
        limit: "25",
        filterText: "login",
        "role.1": "REVIEWER",
        "username.1": "jordan",
      });
      expect(page.items.map((item) => item.number)).toEqual([7]);
      expect(page.items[0]).toMatchObject({
        url: "https://git.acme.test/bitbucket/projects/ENG/repos/web/pull-requests/7",
        author: { login: "jordan", name: "Jordan" },
        headBranch: "feat/login",
        baseBranch: "main",
        state: "open",
        reviewDecision: "changes-requested",
        createdAt: "2026-07-01T00:00:00.000Z",
      });
      expect(page).toMatchObject({ truncated: true, continues: true, resumeAfter: "50" });
    }),
  );

  it.effect("reads a pull request with its line counts, mergeability and builds", () =>
    Effect.gen(function* () {
      const { provider } = fakeServer({
        [`GET ${REPO}/pull-requests/7`]: () => pullRequest(7),
        [`GET ${REPO}/pull-requests/7/diff`]: () => ({
          diffs: [
            {
              source: { toString: "src/a.ts" },
              destination: { toString: "src/a.ts" },
              hunks: [
                {
                  sourceLine: 1,
                  sourceSpan: 1,
                  destinationLine: 1,
                  destinationSpan: 2,
                  segments: [
                    { type: "REMOVED", lines: [{ line: "old" }] },
                    { type: "ADDED", lines: [{ line: "new" }, { line: "more" }] },
                  ],
                },
              ],
            },
          ],
        }),
        [`GET ${REPO}/pull-requests/7/merge`]: () => ({ canMerge: false, conflicted: true }),
        [`GET /bitbucket/rest/build-status/1.0/commits/${"a".repeat(40)}`]: () => ({
          values: [{ state: "FAILED", key: "ci", name: "Build", url: "https://ci.test/1" }],
        }),
      });
      const api = yield* provider;
      const detail = yield* api.getChangeRequest({ ...target, number: 7 });
      expect(detail).toMatchObject({
        body: "Why it matters",
        additions: 2,
        deletions: 1,
        changedFiles: 1,
        mergeability: "conflicting",
        checksState: "failing",
        reviewers: [{ login: "tess" }],
      });
      expect(detail.checks).toEqual([
        { name: "Build", status: "failure", description: null, url: "https://ci.test/1" },
      ]);
    }),
  );

  it.effect("turns activity into conversation, review threads and reviews", () =>
    Effect.gen(function* () {
      const { provider } = fakeServer({
        [`GET ${REPO}/pull-requests/7`]: () => pullRequest(7),
        [`GET ${REPO}/pull-requests/7/activities`]: () => ({
          isLastPage: true,
          values: [
            { id: 3, createdDate: 3_000, user: TESS, action: "REVIEWED" },
            {
              id: 2,
              createdDate: 2_000,
              user: TESS,
              action: "COMMENTED",
              comment: {
                id: 20,
                text: "Rename this",
                author: TESS,
                createdDate: 2_000,
                comments: [{ id: 21, text: "Done", author: JORDAN, createdDate: 2_500 }],
              },
              commentAnchor: { path: "src/a.ts", line: 4, lineType: "ADDED", fileType: "TO" },
            },
            {
              id: 1,
              createdDate: 1_000,
              user: JORDAN,
              action: "COMMENTED",
              comment: { id: 10, text: "Ready for review", author: JORDAN, createdDate: 1_000 },
            },
          ],
        }),
        [`GET ${REPO}/pull-requests/7/commits`]: () => ({
          values: [
            {
              id: "b".repeat(40),
              message: "Second\n\nbody",
              authorTimestamp: 5_000,
              author: JORDAN,
            },
            { id: "c".repeat(40), message: "First", authorTimestamp: 4_000, author: JORDAN },
          ],
        }),
      });
      const api = yield* provider;
      const activity = yield* api.getChangeRequestActivity({ ...target, number: 7 });
      expect(
        activity.comments.map((comment) => [comment.kind, comment.body, comment.reviewState]),
      ).toEqual([
        ["issue-comment", "Ready for review", null],
        ["review", "", "CHANGES_REQUESTED"],
      ]);
      expect(activity.reviewThreads).toEqual([
        expect.objectContaining({
          id: "20",
          path: "src/a.ts",
          line: 4,
          side: "right",
          isResolved: false,
          comments: [
            expect.objectContaining({ body: "Rename this" }),
            expect.objectContaining({
              body: "Done",
              author: expect.objectContaining({ login: "jordan" }),
            }),
          ],
        }),
      ]);
      expect(activity.commits.map((commit) => commit.messageHeadline)).toEqual(["First", "Second"]);
    }),
  );

  it.effect("writes the diff as a unified patch", () =>
    Effect.gen(function* () {
      const { provider, requests } = fakeServer({
        [`GET ${REPO}/pull-requests/7/diff`]: () => ({
          diffs: [
            {
              source: null,
              destination: { toString: "docs/new.md" },
              hunks: [
                {
                  sourceLine: 0,
                  sourceSpan: 0,
                  destinationLine: 1,
                  destinationSpan: 1,
                  segments: [{ type: "ADDED", lines: [{ line: "# New" }] }],
                },
              ],
            },
          ],
        }),
      });
      const api = yield* provider;
      const diff = yield* api.getDiff({ ...target, number: 7 });
      expect(requests[0]!.query.get("contextLines")).toBe("3");
      expect(diff.patch).toBe(
        [
          "diff --git a/docs/new.md b/docs/new.md",
          "new file mode 100644",
          "--- /dev/null",
          "+++ b/docs/new.md",
          "@@ -0,0 +1,1 @@",
          "+# New",
          "",
        ].join("\n"),
      );
    }),
  );

  it.effect("merges with the pull request's version and approves as the viewer", () =>
    Effect.gen(function* () {
      const { provider, requests } = fakeServer({
        [`GET ${REPO}/pull-requests/7`]: () => pullRequest(7),
        [`POST ${REPO}/pull-requests/7/merge`]: () =>
          pullRequest(7, { state: "MERGED", closedDate: 9_000 }),
        [`POST ${REPO}/pull-requests/7/comments`]: () => ({ id: 30 }),
        "GET /bitbucket/rest/api/1.0/application-properties": () =>
          new Response("{}", {
            headers: { "x-ausername": "Tess", "content-type": "application/json" },
          }),
        "GET /bitbucket/rest/api/1.0/users/Tess": () => TESS,
        [`PUT ${REPO}/pull-requests/7/participants/tess`]: () => ({}),
      });
      const api = yield* provider;
      const merged = yield* api.runAction({
        ...target,
        number: 7,
        action: "merge",
        mergeMethod: "squash",
      });
      expect(merged).toMatchObject({ state: "merged", mergedAt: "1970-01-01T00:00:09.000Z" });
      const merge = requests.find((request) => request.path.endsWith("/merge"));
      expect(merge?.query.get("version")).toBe("3");
      expect(merge?.body).toEqual({ strategyId: "squash" });

      yield* api.submitReview({
        ...target,
        number: 7,
        verdict: "approve",
        body: "Looks good",
        comments: [{ path: "src/a.ts", position: { kind: "deleted", oldLine: 2 }, body: "Why?" }],
      });
      const comments = requests.filter((request) => request.path.endsWith("/comments"));
      expect(comments.map((request) => request.body)).toEqual([
        {
          text: "Why?",
          anchor: {
            path: "src/a.ts",
            diffType: "EFFECTIVE",
            line: 2,
            lineType: "REMOVED",
            fileType: "FROM",
          },
        },
        { text: "Looks good" },
      ]);
      expect(requests.at(-1)).toMatchObject({
        method: "PUT",
        body: { user: { name: "tess" }, status: "APPROVED" },
      });
    }),
  );

  it.effect("refuses another host and an unconfigured server with a way to fix it", () =>
    Effect.gen(function* () {
      const api = yield* fakeServer({}).provider;
      const elsewhere = yield* api
        .getChangeRequest({ ...target, host: "other.acme.test", number: 7 })
        .pipe(Effect.flip);
      expect(elsewhere.detail).toBe(
        "Settings name git.acme.test as the Bitbucket Server, not other.acme.test.",
      );

      const unconfigured = yield* fakeServer(
        {},
        { serverUrl: "http://git.acme.test", accessToken: "x" },
      ).provider;
      const missing = yield* unconfigured.getViewer({ cwd: "/w/web" }).pipe(Effect.flip);
      expect(missing.reason).toBe("unauthenticated");
    }),
  );
});
