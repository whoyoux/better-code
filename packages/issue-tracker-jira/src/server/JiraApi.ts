/**
 * Jira's REST API, in two dialects: Cloud (v3, email and API token, ADF text) and Server or Data
 * Center (v2, personal access token, wiki markup text), each sent to the site saved beside the
 * secret. Jira writes its refusals for people, so they pass through.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { type IssueCommentAudience, IssueTrackerKind } from "@better-code/contracts";
import {
  IssueTrackerError,
  type IssueTrackerCredential,
} from "@better-code/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@better-code/source-control-core/server/IssueTrackerHost";

import { adfToMarkdown, hasUnwritableContent, markdownToAdf } from "./adf.ts";
import { markdownToWiki, wikiHasUnwritableContent, wikiToMarkdown } from "./wiki.ts";

export const KIND = IssueTrackerKind.make("jira");
export const SERVER_KIND = IssueTrackerKind.make("jira-server");
const REQUEST_TIMEOUT = "30 seconds";
const PAGE = 100;
/** Pages read of a list that only feeds a picker; past it the list is reported truncated. */
const MAX_PAGES = 5;

/** Cloud names a person by `accountId`; Server and Data Center by the username in `name`. */
const User = Schema.Struct({
  accountId: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  emailAddress: Schema.optional(Schema.NullOr(Schema.String)),
  accountType: Schema.optional(Schema.NullOr(Schema.String)),
  avatarUrls: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
});
export type JiraUser = typeof User.Type;

/** What filters and writes name the person by. */
export const userId = (user: JiraUser) => user.accountId ?? user.name ?? "";

const Status = Schema.Struct({
  name: Schema.String,
  statusCategory: Schema.optional(Schema.NullOr(Schema.Struct({ key: Schema.String }))),
});
export type JiraStatus = typeof Status.Type;

const Transition = Schema.Struct({ id: Schema.String, name: Schema.String, to: Status });
export type JiraTransition = typeof Transition.Type;

const History = Schema.Struct({
  id: Schema.String,
  author: Schema.optional(Schema.NullOr(User)),
  created: Schema.String,
  items: Schema.Array(
    Schema.Struct({
      field: Schema.String,
      fromString: Schema.optional(Schema.NullOr(Schema.String)),
      toString: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
});
export type JiraHistory = typeof History.Type;

const IssueProject = Schema.Struct({
  key: Schema.String,
  projectTypeKey: Schema.optional(Schema.String),
});

const Issue = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  fields: Schema.Struct({
    summary: Schema.String,
    status: Status,
    project: Schema.optional(IssueProject),
    reporter: Schema.optional(Schema.NullOr(User)),
    assignee: Schema.optional(Schema.NullOr(User)),
    labels: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
    created: Schema.String,
    updated: Schema.String,
    resolutiondate: Schema.optional(Schema.NullOr(Schema.String)),
    description: Schema.optional(Schema.Unknown),
  }),
  transitions: Schema.optional(Schema.Array(Transition)),
  changelog: Schema.optional(Schema.Struct({ histories: Schema.Array(History) })),
});
export type JiraIssue = typeof Issue.Type;

const Comment = Schema.Struct({
  id: Schema.String,
  author: Schema.optional(Schema.NullOr(User)),
  body: Schema.optional(Schema.Unknown),
  created: Schema.String,
  /** False on a Service Management internal note. */
  jsdPublic: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
export type JiraComment = typeof Comment.Type;

const IssueType = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  subtask: Schema.optional(Schema.Boolean),
});

const ISSUE_FIELDS = [
  "summary",
  "status",
  "project",
  "reporter",
  "assignee",
  "labels",
  "created",
  "updated",
  "resolutiondate",
];

const ErrorBody = Schema.fromJsonString(
  Schema.Struct({
    errorMessages: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
    errors: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
    message: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

interface JiraSite {
  /** Where the REST paths and `/browse` links go: an origin, or one with Data Center's context path. */
  readonly origin: string;
  readonly sign: (
    request: HttpClientRequest.HttpClientRequest,
  ) => HttpClientRequest.HttpClientRequest;
}

const failFor =
  (tracker: IssueTrackerKind) =>
  (
    operation: string,
    reason: IssueTrackerError["reason"],
    detail: string,
    extra: { readonly retryAt?: number | undefined; readonly cause?: unknown } = {},
  ) =>
    new IssueTrackerError({
      tracker,
      operation,
      reason,
      detail,
      ...(extra.retryAt === undefined ? {} : { retryAt: extra.retryAt }),
      ...(extra.cause === undefined ? {} : { cause: extra.cause }),
    });

export const fail = failFor(KIND);

/**
 * `acme`, `acme.atlassian.net` or any page of the site, as the origin requests go to. Https only:
 * the email and token ride on every request.
 */
export function siteOrigin(site: string): string | null {
  const trimmed = site.trim();
  const named = /^[a-z0-9-]+$/i.test(trimmed) ? `${trimmed}.atlassian.net` : trimmed;
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(named) ? named : `https://${named}`);
  return url === null || url.protocol !== "https:" || !url.hostname.includes(".")
    ? null
    : url.origin;
}

/**
 * A Data Center address as the base its REST paths hang from: the origin plus any context path
 * (`/jira`), with a pasted page's own path cut off. Https only: the token rides on every request.
 */
export function serverBase(site: string): string | null {
  const trimmed = site.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  if (url === null || url.protocol !== "https:" || !url.hostname.includes(".")) return null;
  const path = url.pathname
    .replace(/\/(?:browse|secure|projects|issues|rest|plugins|login\.jsp)(?:\/.*|$)/u, "")
    .replace(/\/+$/u, "");
  return `${url.origin}${path}`;
}

interface Dialect {
  readonly kind: IssueTrackerKind;
  readonly version: "2" | "3";
  readonly server: boolean;
  readonly site: (
    operation: string,
    credential: IssueTrackerCredential,
  ) => Effect.Effect<JiraSite, IssueTrackerError>;
  readonly text: {
    readonly toMarkdown: (body: unknown) => string;
    readonly fromMarkdown: (markdown: string) => unknown;
    readonly unwritable: (body: unknown) => boolean;
  };
  readonly userRef: (id: string) => Readonly<Record<string, string>>;
  readonly host: (credential: IssueTrackerCredential) => string | undefined;
  readonly rejected: string;
}

const CLOUD: Dialect = {
  kind: KIND,
  version: "3",
  server: false,
  site: (operation, credential) => {
    const origin = siteOrigin(credential.fields["site"] ?? "");
    const email = credential.fields["email"]?.trim() ?? "";
    if (origin === null) {
      return Effect.fail(
        fail(operation, "unauthenticated", "Enter the Jira site as yourteam.atlassian.net."),
      );
    }
    if (email.length === 0) {
      return Effect.fail(fail(operation, "unauthenticated", "Enter the Jira account's email."));
    }
    return Effect.succeed({
      origin,
      sign: HttpClientRequest.basicAuth(email, credential.token),
    });
  },
  text: {
    toMarkdown: adfToMarkdown,
    fromMarkdown: markdownToAdf,
    unwritable: hasUnwritableContent,
  },
  userRef: (accountId) => ({ accountId }),
  host: (credential) => URL.parse(siteOrigin(credential.fields["site"] ?? "") ?? "")?.hostname,
  rejected: "Jira rejected the email or API token.",
};

const SERVER: Dialect = {
  kind: SERVER_KIND,
  version: "2",
  server: true,
  site: (operation, credential) => {
    const origin = serverBase(credential.fields["site"] ?? "");
    return origin === null
      ? Effect.fail(
          failFor(SERVER_KIND)(
            operation,
            "unauthenticated",
            "Enter the Jira address as https://jira.yourcompany.com.",
          ),
        )
      : Effect.succeed({ origin, sign: HttpClientRequest.bearerToken(credential.token) });
  },
  text: {
    toMarkdown: wikiToMarkdown,
    fromMarkdown: markdownToWiki,
    unwritable: wikiHasUnwritableContent,
  },
  userRef: (name) => ({ name }),
  host: (credential) => URL.parse(serverBase(credential.fields["site"] ?? "") ?? "")?.host,
  rejected: "Jira rejected the personal access token.",
};

function retryAt(value: string | undefined, now: number): number | undefined {
  const seconds = /^\d+$/u.test(value?.trim() ?? "") ? Number(value) : Number.NaN;
  return Number.isSafeInteger(seconds) ? now + seconds * 1_000 : undefined;
}

type Query = Readonly<Record<string, string | number | undefined>>;

export class JiraApi extends Context.Service<
  JiraApi,
  {
    readonly kind: IssueTrackerKind;
    readonly fail: ReturnType<typeof failFor>;
    /** How descriptions and comments are written: ADF on Cloud, wiki markup on Data Center. */
    readonly text: Dialect["text"];
    /** The field value that names a person in a write. */
    readonly userRef: Dialect["userRef"];
    /** The host a credential's site is on, for showing which workspace it reaches. */
    readonly host: Dialect["host"];
    /** The site issues are linked on. Fails when Jira is not connected. */
    readonly origin: Effect.Effect<string, IssueTrackerError>;
    /** Takes the credential so it can vet a new one before it is stored. */
    readonly myself: (
      credential?: IssueTrackerCredential,
    ) => Effect.Effect<JiraUser, IssueTrackerError>;
    readonly projects: (
      credential?: IssueTrackerCredential,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly key: string; readonly name: string }>,
      IssueTrackerError
    >;
    readonly search: (input: {
      readonly jql: string;
      readonly limit: number;
      readonly pageToken?: string | undefined;
    }) => Effect.Effect<
      { readonly issues: ReadonlyArray<JiraIssue>; readonly nextPageToken: string | null },
      IssueTrackerError
    >;
    /** With the description, the transitions the account may make, and the change history. */
    readonly getIssue: (key: string) => Effect.Effect<JiraIssue, IssueTrackerError>;
    /** Newest first, `startAt` counting from the newest. */
    readonly getComments: (input: {
      readonly key: string;
      readonly startAt: number;
      readonly limit: number;
    }) => Effect.Effect<
      { readonly comments: ReadonlyArray<JiraComment>; readonly total: number },
      IssueTrackerError
    >;
    /** Which of the named permissions the account holds on the issue. */
    readonly permissions: (
      key: string,
      names: ReadonlyArray<string>,
    ) => Effect.Effect<Readonly<Record<string, boolean>>, IssueTrackerError>;
    readonly issueTypes: (
      project: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly id: string; readonly name: string; readonly subtask: boolean }>,
      IssueTrackerError
    >;
    readonly createIssue: (
      fields: Record<string, unknown>,
    ) => Effect.Effect<{ readonly key: string }, IssueTrackerError>;
    readonly updateIssue: (
      key: string,
      fields: Record<string, unknown>,
    ) => Effect.Effect<void, IssueTrackerError>;
    readonly transition: (key: string, id: string) => Effect.Effect<void, IssueTrackerError>;
    /** On a Service Management issue the comment is an internal note unless `audience` is public. */
    readonly addComment: (
      key: string,
      body: unknown,
      audience: IssueCommentAudience | undefined,
    ) => Effect.Effect<void, IssueTrackerError>;
    readonly labels: Effect.Effect<
      { readonly names: ReadonlyArray<string>; readonly truncated: boolean },
      IssueTrackerError
    >;
    readonly assignable: (
      project: string,
      filter?: { readonly query: string } | { readonly id: string },
    ) => Effect.Effect<
      { readonly users: ReadonlyArray<JiraUser>; readonly truncated: boolean },
      IssueTrackerError
    >;
    /** People matching a name or email, for turning what a client sent into an account id. */
    readonly findUsers: (
      query: string,
    ) => Effect.Effect<ReadonlyArray<JiraUser>, IssueTrackerError>;
  }
>()("@better-code/issue-tracker-jira/server/JiraApi") {}

const makeFor = Effect.fn("JiraApi.make")(function* (dialect: Dialect) {
  const httpClient = yield* HttpClient.HttpClient;
  const host = yield* IssueTrackerHost.IssueTrackerHost;
  const fail = failFor(dialect.kind);
  const toSite = dialect.site;
  const api = (path: string) => `/rest/api/${dialect.version}${path}`;

  const storedSite = (operation: string) =>
    host.credentials.get(dialect.kind).pipe(
      Effect.flatMap(
        Effect.fromOption(() =>
          fail(operation, "unauthenticated", "Jira is not connected on this server."),
        ),
      ),
      Effect.flatMap((credential) => toSite(operation, credential)),
    );

  const refusal = Effect.fn("JiraApi.refusal")(function* (
    operation: string,
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.fn.Return<never, IssueTrackerError> {
    const now = yield* Clock.currentTimeMillis;
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const said = Option.match(decodeErrorBody(body), {
      onNone: () => undefined,
      onSome: (error) =>
        [...(error.errorMessages ?? []), ...Object.values(error.errors ?? {}), error.message]
          .find((message) => message != null && message.trim().length > 0)
          ?.trim(),
    });
    if (response.status === 429) {
      return yield* fail(operation, "rate-limited", "Jira's rate limit was reached.", {
        retryAt: retryAt(response.headers["retry-after"], now),
      });
    }
    if (response.status === 401) {
      return yield* fail(operation, "unauthenticated", dialect.rejected);
    }
    if (response.status === 404) {
      return yield* fail(operation, "not-found", said ?? "Jira has nothing at that address.");
    }
    return yield* fail(
      operation,
      "failed",
      said ??
        (response.status === 403
          ? "This Jira account is not allowed to do that."
          : `Jira returned HTTP ${response.status}.`),
    );
  });

  const send = Effect.fn("JiraApi.send")(function* <S extends Schema.Top>(
    operation: string,
    schema: S,
    request: {
      readonly method: "GET" | "POST" | "PUT";
      readonly path: string;
      readonly query?: Query;
      readonly body?: unknown;
      readonly credential?: IssueTrackerCredential | undefined;
    },
  ): Effect.fn.Return<S["Type"], IssueTrackerError, S["DecodingServices"]> {
    yield* Effect.annotateCurrentSpan({ "jira.operation": operation });
    const site =
      request.credential === undefined
        ? yield* storedSite(operation)
        : yield* toSite(operation, request.credential);
    const base = HttpClientRequest.make(request.method)(`${site.origin}${request.path}`, {
      urlParams: Object.entries(request.query ?? {}).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)] as const],
      ),
    }).pipe(HttpClientRequest.acceptJson, site.sign);
    const unreachable = (cause: unknown) =>
      fail(operation, "failed", "Jira could not be reached.", { cause });
    // The deadline covers the body too: a site can send its headers and then stall.
    return yield* Effect.gen(function* () {
      const response = yield* httpClient
        .execute(
          request.body === undefined
            ? base
            : base.pipe(HttpClientRequest.bodyJsonUnsafe(request.body)),
        )
        .pipe(Effect.mapError(unreachable));
      if (response.status < 200 || response.status >= 300) {
        return yield* refusal(operation, response);
      }
      // A write answers 204 with no body; `Schema.Void` reads nothing.
      if (response.status === 204) return undefined as S["Type"];
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError((cause) =>
          fail(operation, "failed", "Jira returned an unexpected body.", { cause }),
        ),
      );
    }).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((error) => (Cause.isTimeoutError(error) ? unreachable(error) : error)),
    );
  });

  /**
   * Reads `startAt` pages until Jira has no more or the cap is reached. A `filtered` endpoint
   * drops entries after paging, so only an empty page ends it.
   */
  const paged = Effect.fn("JiraApi.paged")(function* <A>(
    read: (startAt: number) => Effect.Effect<ReadonlyArray<A>, IssueTrackerError>,
    filtered = false,
  ): Effect.fn.Return<
    { readonly items: ReadonlyArray<A>; readonly truncated: boolean },
    IssueTrackerError
  > {
    const items: A[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const batch = yield* read(page * PAGE);
      items.push(...batch);
      if (filtered ? batch.length === 0 : batch.length < PAGE) return { items, truncated: false };
    }
    return { items, truncated: true };
  });

  const myself: JiraApi["Service"]["myself"] = (credential) =>
    send("myself", User, { method: "GET", path: api("/myself"), credential });

  const projects: JiraApi["Service"]["projects"] = (credential) =>
    dialect.server
      ? send("projects", Schema.Array(Schema.Struct({ key: Schema.String, name: Schema.String })), {
          method: "GET",
          path: api("/project"),
          credential,
        })
      : paged((startAt) =>
          send(
            "projects",
            Schema.Struct({
              values: Schema.Array(Schema.Struct({ key: Schema.String, name: Schema.String })),
            }),
            {
              method: "GET",
              path: api("/project/search"),
              query: { startAt, maxResults: PAGE, orderBy: "name" },
              credential,
            },
          ).pipe(Effect.map((page) => page.values)),
        ).pipe(Effect.map((page) => page.items));

  const searchServer: JiraApi["Service"]["search"] = (input) => {
    const startAt = /^\d+$/u.test(input.pageToken ?? "") ? Number(input.pageToken) : 0;
    return send("search", Schema.Struct({ issues: Schema.Array(Issue), total: Schema.Number }), {
      method: "POST",
      path: api("/search"),
      body: { jql: input.jql, startAt, maxResults: input.limit, fields: ISSUE_FIELDS },
    }).pipe(
      Effect.map((page) => {
        const read = startAt + page.issues.length;
        return {
          issues: page.issues,
          nextPageToken: page.issues.length > 0 && read < page.total ? String(read) : null,
        };
      }),
    );
  };

  const search: JiraApi["Service"]["search"] = (input) =>
    dialect.server
      ? searchServer(input)
      : send(
          "search",
          Schema.Struct({
            issues: Schema.Array(Issue),
            nextPageToken: Schema.optional(Schema.NullOr(Schema.String)),
          }),
          {
            method: "POST",
            path: api("/search/jql"),
            body: {
              jql: input.jql,
              maxResults: input.limit,
              fields: ISSUE_FIELDS,
              ...(input.pageToken === undefined ? {} : { nextPageToken: input.pageToken }),
            },
          },
        ).pipe(
          Effect.map((page) => ({
            issues: page.issues,
            nextPageToken: page.nextPageToken ?? null,
          })),
        );

  const getIssue: JiraApi["Service"]["getIssue"] = (key) =>
    send("getIssue", Issue, {
      method: "GET",
      path: api(`/issue/${encodeURIComponent(key)}`),
      query: {
        fields: [...ISSUE_FIELDS, "description"].join(","),
        expand: "transitions,changelog",
      },
    });

  const getComments: JiraApi["Service"]["getComments"] = (input) =>
    send("getComments", Schema.Struct({ comments: Schema.Array(Comment), total: Schema.Number }), {
      method: "GET",
      path: api(`/issue/${encodeURIComponent(input.key)}/comment`),
      query: { startAt: input.startAt, maxResults: input.limit, orderBy: "-created" },
    });

  const permissions: JiraApi["Service"]["permissions"] = (key, names) =>
    send(
      "permissions",
      Schema.Struct({
        permissions: Schema.Record(
          Schema.String,
          Schema.Struct({ havePermission: Schema.Boolean }),
        ),
      }),
      {
        method: "GET",
        path: api("/mypermissions"),
        query: { issueKey: key, permissions: names.join(",") },
      },
    ).pipe(
      Effect.map((answer) =>
        Object.fromEntries(
          names.map((name) => [name, answer.permissions[name]?.havePermission === true]),
        ),
      ),
    );

  const issueTypes: JiraApi["Service"]["issueTypes"] = (project) =>
    send(
      "issueTypes",
      // Cloud lists them as `issueTypes`, Data Center as `values`.
      Schema.Struct({
        issueTypes: Schema.optional(Schema.Array(IssueType)),
        values: Schema.optional(Schema.Array(IssueType)),
      }),
      {
        method: "GET",
        path: api(`/issue/createmeta/${encodeURIComponent(project)}/issuetypes`),
        query: { maxResults: PAGE },
      },
    ).pipe(
      Effect.map((answer) =>
        (answer.issueTypes ?? answer.values ?? []).map((type) => ({
          ...type,
          subtask: type.subtask === true,
        })),
      ),
    );

  const createIssue: JiraApi["Service"]["createIssue"] = (fields) =>
    send("createIssue", Schema.Struct({ key: Schema.String }), {
      method: "POST",
      path: api("/issue"),
      body: { fields },
    });

  const updateIssue: JiraApi["Service"]["updateIssue"] = (key, fields) =>
    send("updateIssue", Schema.Void, {
      method: "PUT",
      path: api(`/issue/${encodeURIComponent(key)}`),
      body: { fields },
    });

  const transition: JiraApi["Service"]["transition"] = (key, id) =>
    send("transition", Schema.Void, {
      method: "POST",
      path: api(`/issue/${encodeURIComponent(key)}/transitions`),
      body: { transition: { id } },
    });

  const addComment: JiraApi["Service"]["addComment"] = Effect.fn("JiraApi.addComment")(
    function* (key, body, audience) {
      const issue = yield* send(
        "addComment",
        Schema.Struct({ fields: Schema.Struct({ project: Schema.optional(IssueProject) }) }),
        {
          method: "GET",
          path: api(`/issue/${encodeURIComponent(key)}`),
          query: { fields: "project" },
        },
      );
      const serviceDesk = issue.fields.project?.projectTypeKey === "service_desk";
      if (!serviceDesk && audience === "internal") {
        return yield* fail(
          "addComment",
          "failed",
          `${key} is not in a Service Management project, so it has no internal notes.`,
        );
      }
      // A service desk comment is a reply the customer sees unless marked internal.
      yield* send("addComment", Schema.Unknown, {
        method: "POST",
        path: api(`/issue/${encodeURIComponent(key)}/comment`),
        body: serviceDesk
          ? {
              body,
              properties: [
                { key: "sd.public.comment", value: { internal: audience !== "public" } },
              ],
            }
          : { body },
      });
    },
  );

  // Data Center has no label list; its JQL autocomplete offers the labels in use.
  const serverLabels = send(
    "labels",
    Schema.Struct({ results: Schema.Array(Schema.Struct({ value: Schema.String })) }),
    {
      method: "GET",
      path: api("/jql/autocompletedata/suggestions"),
      query: { fieldName: "labels", fieldValue: "" },
    },
  ).pipe(
    Effect.map((answer) => ({
      names: answer.results.map((result) => result.value),
      truncated: true,
    })),
  );

  const labels: JiraApi["Service"]["labels"] = dialect.server
    ? serverLabels
    : paged((startAt) =>
        send("labels", Schema.Struct({ values: Schema.Array(Schema.String) }), {
          method: "GET",
          path: api("/label"),
          query: { startAt, maxResults: PAGE },
        }).pipe(Effect.map((page) => page.values)),
      ).pipe(Effect.map((page) => ({ names: page.items, truncated: page.truncated })));

  const assignable: JiraApi["Service"]["assignable"] = (project, filter) =>
    paged(
      (startAt) =>
        send("assignable", Schema.Array(User), {
          method: "GET",
          path: api("/user/assignable/search"),
          query: {
            project,
            startAt,
            maxResults: PAGE,
            ...(filter === undefined
              ? {}
              : dialect.server
                ? { username: "query" in filter ? filter.query : filter.id }
                : "query" in filter
                  ? { query: filter.query }
                  : { accountId: filter.id }),
          },
        }),
      // Jira drops users the caller may not see after paging, so a short page is not the last.
      true,
    ).pipe(Effect.map((page) => ({ users: page.items, truncated: page.truncated })));

  const findUsers: JiraApi["Service"]["findUsers"] = (query) =>
    send("findUsers", Schema.Array(User), {
      method: "GET",
      path: api("/user/search"),
      query: dialect.server ? { username: query, maxResults: 20 } : { query, maxResults: 20 },
    });

  return JiraApi.of({
    kind: dialect.kind,
    fail,
    text: dialect.text,
    userRef: dialect.userRef,
    host: dialect.host,
    origin: storedSite("origin").pipe(Effect.map((site) => site.origin)),
    myself,
    projects,
    search,
    getIssue,
    getComments,
    permissions,
    issueTypes,
    createIssue,
    updateIssue,
    transition,
    addComment,
    labels,
    assignable,
    findUsers,
  });
});

export const make = makeFor(CLOUD);
export const makeServer = makeFor(SERVER);

export const layer = Layer.effect(JiraApi, make);
export const serverLayer = Layer.effect(JiraApi, makeServer);
