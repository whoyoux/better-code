import {
  makeProviderSettingsSchema,
  SettingsSecretValue,
  SourceControlProviderKind,
  TrimmedString,
} from "@better-code/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  type GitRemoteHost,
  type ParsedChangeRequestUrl,
  projectChangeRequestHost,
} from "@better-code/source-control-core/shared/definition";
import { parseUrl } from "@better-code/shared/url";
import { icon } from "./icon.ts";

export const KIND = SourceControlProviderKind.make("bitbucket-server");

/** Any context path, then Bitbucket Server's own route for a repository's page. */
const REPOSITORY_PATH = /^(.*?)\/projects\/([^/]+)\/repos\/([^/]+)(?:\/(.*))?$/u;
const CHANGE_REQUEST_ROUTE = /^pull-requests\/(\d+)(?:\/|$)/u;
const COMMIT_ROUTE = /^commits\/([0-9a-f]{7,40})\/?$/iu;
const FULL_COMMIT_SHA = /^[0-9a-f]{40}$/iu;
/** HTTP clones live under `/scm/`, after any context path. */
const SCM_KEY = /^([^/]+)(?:\/.*?)?\/scm\/([^/]+\/[^/]+?)(?:\.git)?$/u;
/** Bitbucket Server's default SSH port; Cloud and the other hosts never use it. */
const SSH_PORT = /^ssh:\/\/[^/]*:7999\//iu;

/**
 * `PROJECT/repo` as projects key it: lower case, which the REST API accepts for both parts. A
 * personal project keeps its `~user` spelling.
 */
export function repositoryOf(project: string, slug: string): string {
  return `${project.toLowerCase()}/${slug.toLowerCase()}`;
}

/** A Bitbucket Server page: the repository it is in, the site's base, and the rest of its path. */
export function parseRepositoryPage(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const match = REPOSITORY_PATH.exec(url.pathname);
  if (match === null) return null;
  const [, context = "", project = "", slug = "", rest = ""] = match;
  const base = `${url.origin}${context}`;
  return {
    host: url.host.toLowerCase(),
    base,
    project,
    slug,
    repository: repositoryOf(decodeURIComponent(project), decodeURIComponent(slug)),
    repositoryUrl: `${base}/projects/${project}/repos/${slug}`,
    rest,
  };
}

export function parseChangeRequestUrl(url: URL): ParsedChangeRequestUrl | null {
  const page = parseRepositoryPage(url);
  const number = Number(CHANGE_REQUEST_ROUTE.exec(page?.rest ?? "")?.[1]);
  return page !== null && Number.isSafeInteger(number) && number > 0
    ? { host: page.host, repository: page.repository, number, repositoryUrl: page.repositoryUrl }
    : null;
}

/** The repository's page on the site, from its web base when known, else the remote's host. */
function repositoryWebUrl(input: {
  readonly host: string;
  readonly repository: string;
  readonly webUrl?: string | undefined;
}): string | null {
  if (input.webUrl && REPOSITORY_PATH.test(URL.parse(input.webUrl)?.pathname ?? "")) {
    return input.webUrl.replace(/\/+$/u, "");
  }
  const [project, slug] = input.repository.split("/");
  if (!project || !slug) return null;
  const base = (input.webUrl || `https://${input.host}`).replace(/\/+$/u, "");
  return `${base}/projects/${encodeURIComponent(project.toUpperCase())}/repos/${encodeURIComponent(slug)}`;
}

function looksLikeBitbucketServer({ remoteUrl, hostname }: GitRemoteHost): boolean {
  if (hostname === "bitbucket.org" || hostname.endsWith(".bitbucket.org")) return false;
  const path = /^https?:\/\//iu.test(remoteUrl) ? (URL.parse(remoteUrl)?.pathname ?? "") : "";
  return (
    /(?:^|\/)scm\/[^/]+\/[^/]+$/u.test(path.replace(/\/+$/u, "")) ||
    SSH_PORT.test(remoteUrl) ||
    hostname.split(".").some((label) => label === "bitbucket" || label === "stash")
  );
}

/** `host/…/scm/project/repo` as `host/project/repo`, the key the repository's pages name. */
function canonicalRepositoryKey(key: string): string | null {
  const match = SCM_KEY.exec(key);
  return match === null ? null : `${match[1]}/${match[2]!.toLowerCase()}`;
}

const text = (annotations: Schema.Annotations.Key<string>) =>
  TrimmedString.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey(annotations),
  );

export const settings = makeProviderSettingsSchema(
  {
    serverUrl: text({
      title: "Server URL",
      description:
        "Your Bitbucket Server or Data Center address, with its context path if it has one.",
      providerSettingsForm: { placeholder: "https://bitbucket.yourcompany.com" },
    }),
    accessToken: SettingsSecretValue.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Access token",
        description:
          "A personal HTTP access token from your Bitbucket profile. Repository read is enough to view pull requests; write also lets you merge, decline, and comment.",
        providerSettingsForm: { control: "password" },
      }),
    ),
  },
  { order: ["serverUrl", "accessToken"] },
);
export type BitbucketServerSettings = typeof settings.Type;

export const definition = defineSourceControl({
  kind: KIND,
  label: "Bitbucket Server",
  pickerLabel: "Bitbucket Server / Data Center",
  icon,
  searchKeywords: ["bitbucket", "data center", "stash", "atlassian"],
  changeRequest: {
    shortLabel: "PR",
    shortLabelWithArticle: "a PR",
    singular: "pull request",
    plural: "pull requests",
  },
  repositoryPathHint: "PROJECT/repository",
  // Every site is self-hosted, so none is the public one.
  publicHost: null,
  publishDescription: "your Bitbucket Server",
  publishHost: (signedInHost) => signedInHost ?? "your Bitbucket Server",
  newRepositoryOwner: () => null,
  defaultCloneTransport: "ssh",
  changeRequestUrl: (input) => {
    const repository = repositoryWebUrl(input);
    return repository === null ? null : `${repository}/pull-requests/${input.number}`;
  },
  parseChangeRequestUrl,
  commitUrl: (input) => {
    const repository = repositoryWebUrl(input);
    return repository === null || !FULL_COMMIT_SHA.test(input.sha)
      ? null
      : `${repository}/commits/${input.sha.toLowerCase()}`;
  },
  parseCommitUrl: (url) => {
    const page = parseRepositoryPage(url);
    const sha = COMMIT_ROUTE.exec(page?.rest ?? "")?.[1];
    return page === null || sha === undefined
      ? null
      : { host: page.host, repository: page.repository, sha: sha.toLowerCase() };
  },
  repositoryUrlFromPage: (url) => parseRepositoryPage(url)?.repositoryUrl ?? null,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set(["merge", "close", "reopen"] as const),
  // Every pull request is also published as `refs/pull-requests/<n>/from`.
  checkoutCommand: ({ number }) =>
    `git fetch origin refs/pull-requests/${number}/from:bettercode-pr-${number} && git switch bettercode-pr-${number}`,
  authorProfileUrl: () => null,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: (reference) => {
    const url = parseUrl(reference);
    return url !== null && parseChangeRequestUrl(url) !== null;
  },
  checkoutChangeRequestHost: () => null,
  recognizeRemote: (remote) =>
    looksLikeBitbucketServer(remote)
      ? { kind: KIND, name: "Bitbucket Server", baseUrl: `https://${remote.host}` }
      : null,
  repositoryKeyFromRemote: canonicalRepositoryKey,
  canonicalRepositoryKey,
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(projectChangeRequestHost(identity, KIND), identity, link),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(projectChangeRequestHost(identity, KIND), identity, link),
  settings,
});
