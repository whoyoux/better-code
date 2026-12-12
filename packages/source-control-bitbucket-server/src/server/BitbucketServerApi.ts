/**
 * Bitbucket Server and Data Center's REST API (1.0), signed with the HTTP access token saved in
 * Settings and sent to the server address saved beside it. The server writes its refusals for
 * people, so they pass through.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
  requireSettingsSecretLiteral,
  type SourceControlProviderAuth,
} from "@better-code/contracts";
import { recognizeRemoteWith } from "@better-code/source-control-core/shared/definition";
import { readSourceControlHostSettings } from "@better-code/source-control-core/shared/definition";
import * as SourceControlHost from "@better-code/source-control-core/server/SourceControlHost";
import type * as SourceControlProvider from "@better-code/source-control-core/server/SourceControlProvider";

import {
  definition,
  KIND,
  parseChangeRequestUrl,
  repositoryOf,
  settings,
} from "../shared/definition.ts";

const REQUEST_TIMEOUT = "30 seconds";

export class BitbucketServerApiError extends Schema.TaggedError<BitbucketServerApiError>()(
  "BitbucketServerApiError",
  {
    operation: Schema.String,
    reason: Schema.Literals([
      "unauthenticated",
      "forbidden",
      "not-found",
      "rate-limited",
      "failed",
    ]),
    detail: Schema.String,
    retryAt: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Bitbucket Server failed in ${this.operation}: ${this.detail}`;
  }
}

const fail = (
  operation: string,
  reason: BitbucketServerApiError["reason"],
  detail: string,
  extra: { readonly retryAt?: number | undefined; readonly cause?: unknown } = {},
) =>
  new BitbucketServerApiError({
    operation,
    reason,
    detail,
    ...(extra.retryAt === undefined ? {} : { retryAt: extra.retryAt }),
    ...(extra.cause === undefined ? {} : { cause: extra.cause }),
  });

export const User = Schema.Struct({
  name: Schema.String,
  slug: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  emailAddress: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.String),
});
export type BitbucketServerUser = typeof User.Type;

const Ref = Schema.Struct({
  id: Schema.String,
  displayId: Schema.String,
  latestCommit: Schema.optional(Schema.NullOr(Schema.String)),
  repository: Schema.optional(
    Schema.Struct({ slug: Schema.String, project: Schema.Struct({ key: Schema.String }) }),
  ),
});

const Participant = Schema.Struct({
  user: User,
  approved: Schema.optional(Schema.Boolean),
  status: Schema.optional(Schema.String),
});
export type BitbucketServerParticipant = typeof Participant.Type;

export const PullRequest = Schema.Struct({
  id: Schema.Number,
  version: Schema.Number,
  title: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.String,
  draft: Schema.optional(Schema.Boolean),
  createdDate: Schema.Number,
  updatedDate: Schema.Number,
  closedDate: Schema.optional(Schema.NullOr(Schema.Number)),
  fromRef: Ref,
  toRef: Ref,
  author: Participant,
  reviewers: Schema.optional(Schema.Array(Participant)),
  participants: Schema.optional(Schema.Array(Participant)),
  links: Schema.optional(
    Schema.Struct({ self: Schema.optional(Schema.Array(Schema.Struct({ href: Schema.String }))) }),
  ),
});
export type BitbucketServerPullRequest = typeof PullRequest.Type;

export const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({
    values: Schema.Array(item),
    isLastPage: Schema.optional(Schema.Boolean),
    nextPageStart: Schema.optional(Schema.NullOr(Schema.Number)),
  });

interface Site {
  /** The origin plus any context path; REST paths and pages hang from it. */
  readonly base: string;
  readonly host: string;
  readonly token: string;
}

/** A server address as its base, with a pasted page's path cut off. Https only: the token rides on every request. */
export function serverBase(address: string): string | null {
  const trimmed = address.trim();
  if (trimmed.length === 0) return null;
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`);
  if (url === null || url.protocol !== "https:" || !url.hostname.includes(".")) return null;
  const path = url.pathname
    .replace(/\/(?:projects|dashboard|users|plugins|rest|scm|login|admin)(?:\/.*|$)/u, "")
    .replace(/\/+$/u, "");
  return `${url.origin}${path}`;
}

/** `PROJECT/repo` as the REST path segment that names it. */
export function repositoryPath(repository: string, operation: string) {
  const [project, slug, ...rest] = repository.split("/");
  if (!project || !slug || rest.length > 0) {
    return Effect.fail(
      fail(operation, "failed", "Bitbucket Server repositories are named PROJECT/repository."),
    );
  }
  const key = project.startsWith("~") ? project : project.toUpperCase();
  return Effect.succeed(
    `/rest/api/1.0/projects/${encodeURIComponent(key)}/repos/${encodeURIComponent(slug.toLowerCase())}`,
  );
}

/** `PROJECT/repo` from a clone URL: `/scm/project/repo.git` over HTTP, `project/repo.git` over SSH. */
export function repositoryFromRemote(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  const scp = /^[^@/\s]+@[^:/\s]+:(.+)$/u.exec(trimmed)?.[1];
  const path = scp ?? URL.parse(trimmed)?.pathname ?? null;
  if (path === null) return null;
  const parts = path
    .replace(/\.git\/?$/u, "")
    .split("/")
    .filter((part) => part.length > 0);
  const scm = parts.lastIndexOf("scm");
  const [project, slug] = scm >= 0 ? parts.slice(scm + 1) : parts.slice(-2);
  return project && slug && (scm < 0 || parts.length === scm + 3)
    ? repositoryOf(decodeURIComponent(project), decodeURIComponent(slug))
    : null;
}

type Query = Readonly<Record<string, string | number | ReadonlyArray<string> | undefined>>;

export interface Request {
  readonly method?: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly query?: Query;
  readonly body?: unknown;
}

export class BitbucketServerApi extends Context.Service<
  BitbucketServerApi,
  {
    /** Fails when no server address and token are saved. */
    readonly site: Effect.Effect<Site, BitbucketServerApiError>;
    readonly json: <S extends Schema.Top>(
      operation: string,
      schema: S,
      request: Request,
    ) => Effect.Effect<S["Type"], BitbucketServerApiError, S["DecodingServices"]>;
    /** The signed-in account, named by its username. */
    readonly viewer: Effect.Effect<BitbucketServerUser, BitbucketServerApiError>;
    /** The `PROJECT/repo` a checkout's Bitbucket Server remote names. */
    readonly repositoryOf: (input: {
      readonly cwd: string;
      readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
      readonly reference?: string | undefined;
    }) => Effect.Effect<string, BitbucketServerApiError>;
    readonly probeAuth: Effect.Effect<SourceControlProviderAuth>;
  }
>()("@better-code/source-control-bitbucket-server/server/BitbucketServerApi") {}

const ErrorBody = Schema.fromJsonString(
  Schema.Struct({
    errors: Schema.optional(
      Schema.Array(Schema.Struct({ message: Schema.optional(Schema.NullOr(Schema.String)) })),
    ),
  }),
);
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

const searchParams = (query: Query) =>
  Object.entries(query).flatMap(([key, value]) =>
    value === undefined
      ? []
      : typeof value === "object"
        ? value.map((item) => [key, item] as const)
        : [[key, String(value)] as const],
  );

export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const host = yield* SourceControlHost.SourceControlHost;

  const site: BitbucketServerApi["Service"]["site"] = Effect.gen(function* () {
    const saved = yield* host.settings
      .getWithSecrets(KIND)
      .pipe(
        Effect.mapError((cause) =>
          fail("site", "failed", "The Bitbucket Server settings could not be read.", { cause }),
        ),
      );
    const configured = readSourceControlHostSettings(settings, saved.sourceControlHosts[KIND]);
    const token = yield* requireSettingsSecretLiteral(
      configured.accessToken,
      saved.secretProviders,
    ).pipe(Effect.mapError((cause) => fail("site", "unauthenticated", cause.message, { cause })));
    const base = serverBase(configured.serverUrl);
    if (base === null || token.trim().length === 0) {
      return yield* fail(
        "site",
        "unauthenticated",
        "Add your Bitbucket Server address and an HTTP access token in Settings → Source control & issues.",
      );
    }
    return { base, host: new URL(base).host.toLowerCase(), token: token.trim() };
  });

  const refusal = Effect.fn("BitbucketServerApi.refusal")(function* (
    operation: string,
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.fn.Return<never, BitbucketServerApiError> {
    const now = yield* Clock.currentTimeMillis;
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    const said = Option.match(decodeErrorBody(body), {
      onNone: () => undefined,
      onSome: (error) =>
        error.errors
          ?.map((entry) => entry.message?.trim())
          .find((message) => message !== undefined && message.length > 0),
    });
    const wait = Number(response.headers["retry-after"]);
    switch (response.status) {
      case 401:
        return yield* fail(
          operation,
          "unauthenticated",
          "Bitbucket Server rejected the access token.",
        );
      case 403:
        return yield* fail(
          operation,
          "forbidden",
          said ?? "This account is not allowed to do that.",
        );
      case 404:
        return yield* fail(
          operation,
          "not-found",
          said ?? "Bitbucket Server has nothing at that address.",
        );
      case 429:
        return yield* fail(
          operation,
          "rate-limited",
          "Bitbucket Server's rate limit was reached.",
          {
            retryAt: Number.isFinite(wait) ? now + wait * 1_000 : undefined,
          },
        );
      default:
        return yield* fail(
          operation,
          "failed",
          said ?? `Bitbucket Server returned HTTP ${response.status}.`,
        );
    }
  });

  const execute = Effect.fn("BitbucketServerApi.execute")(function* (
    operation: string,
    request: Request,
  ) {
    yield* Effect.annotateCurrentSpan({ "bitbucketServer.operation": operation });
    const { base, token } = yield* site;
    const built = HttpClientRequest.make(request.method ?? "GET")(`${base}${request.path}`, {
      urlParams: searchParams(request.query ?? {}),
    }).pipe(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(token));
    const unreachable = (cause: unknown) =>
      fail(operation, "failed", "Bitbucket Server could not be reached.", { cause });
    const response = yield* httpClient
      .execute(
        request.body === undefined
          ? built
          : built.pipe(HttpClientRequest.bodyJsonUnsafe(request.body)),
      )
      .pipe(Effect.mapError(unreachable));
    if (response.status < 200 || response.status >= 300) return yield* refusal(operation, response);
    return response;
  });

  const json: BitbucketServerApi["Service"]["json"] = Effect.fn("BitbucketServerApi.json")(
    function* (operation, schema, request) {
      const response = yield* execute(operation, request);
      if (response.status === 204) return undefined as never;
      return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
        Effect.mapError((cause) =>
          fail(operation, "failed", "Bitbucket Server returned an unexpected body.", { cause }),
        ),
      );
    },
    (effect, operation) =>
      effect.pipe(
        // The deadline covers the body too: a server can send its headers and then stall.
        Effect.timeout(REQUEST_TIMEOUT),
        Effect.mapError((error) =>
          Cause.isTimeoutError(error)
            ? fail(operation, "failed", "Bitbucket Server could not be reached.", { cause: error })
            : error,
        ),
      ),
  );

  // Every authenticated answer names its account in this header; the properties need no access.
  const viewer: BitbucketServerApi["Service"]["viewer"] = Effect.gen(function* () {
    const response = yield* execute("viewer", { path: "/rest/api/1.0/application-properties" });
    const name = response.headers["x-ausername"]?.trim();
    if (!name) {
      return yield* fail(
        "viewer",
        "unauthenticated",
        "Bitbucket Server did not accept the access token.",
      );
    }
    return yield* json("viewer", User, {
      path: `/rest/api/1.0/users/${encodeURIComponent(name)}`,
    }).pipe(Effect.orElseSucceed(() => ({ name })));
  }).pipe(
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.mapError((error) =>
      Cause.isTimeoutError(error)
        ? fail("viewer", "failed", "Bitbucket Server could not be reached.", { cause: error })
        : error,
    ),
  );

  const repositoryOfCheckout: BitbucketServerApi["Service"]["repositoryOf"] = Effect.fn(
    "BitbucketServerApi.repositoryOf",
  )(function* (input) {
    const link = input.reference ? URL.parse(input.reference) : null;
    const parsed = link === null ? null : parseChangeRequestUrl(link);
    if (parsed !== null) return parsed.repository;
    if (input.context?.provider.kind === KIND) {
      const named = repositoryFromRemote(input.context.remoteUrl);
      if (named !== null) return named;
    }
    const remotes = yield* host.git.remotes(input.cwd).pipe(
      Effect.flatten,
      Effect.mapError((cause) =>
        fail("repositoryOf", "failed", "The checkout's remotes could not be read.", { cause }),
      ),
    );
    for (const remote of remotes.remotes) {
      if (recognizeRemoteWith(definition, remote.url) === null) continue;
      const named = repositoryFromRemote(remote.url);
      if (named !== null) return named;
    }
    return yield* fail(
      "repositoryOf",
      "not-found",
      "This checkout has no Bitbucket Server remote.",
    );
  });

  const probeAuth: BitbucketServerApi["Service"]["probeAuth"] = Effect.gen(function* () {
    const reached = yield* site.pipe(Effect.option);
    if (Option.isNone(reached)) {
      return {
        status: "unauthenticated",
        account: Option.none(),
        host: Option.none(),
        detail: Option.some("Add a server address and HTTP access token in Settings."),
      } satisfies SourceControlProviderAuth;
    }
    const me = yield* viewer.pipe(Effect.result);
    return me._tag === "Success"
      ? ({
          status: "authenticated",
          account: Option.some(me.success.displayName?.trim() || me.success.name),
          host: Option.some(reached.value.host),
          detail: Option.none(),
        } satisfies SourceControlProviderAuth)
      : ({
          status: me.failure.reason === "unauthenticated" ? "unauthenticated" : "unknown",
          account: Option.none(),
          host: Option.some(reached.value.host),
          detail: Option.some(me.failure.detail),
        } satisfies SourceControlProviderAuth);
  });

  return BitbucketServerApi.of({
    site,
    json,
    viewer,
    repositoryOf: repositoryOfCheckout,
    probeAuth,
  });
});

export const layer = Layer.effect(BitbucketServerApi, make);
