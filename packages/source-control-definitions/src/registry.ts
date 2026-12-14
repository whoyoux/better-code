import * as AzureDevOps from "@better-code/source-control-azure-devops/shared/definition";
import * as Bitbucket from "@better-code/source-control-bitbucket/shared/definition";
import * as BitbucketServer from "@better-code/source-control-bitbucket-server/shared/definition";
import { makeSourceControlDefinitionRegistry } from "@better-code/source-control-core/shared/definition";
import * as CursorOrigin from "@better-code/source-control-cursor-origin/shared/definition";
import * as Forgejo from "@better-code/source-control-forgejo/shared/definition";
import * as GitCafe from "@better-code/source-control-gitcafe/shared/definition";
import * as GitHub from "@better-code/source-control-github/shared/definition";
import * as GitLab from "@better-code/source-control-gitlab/shared/definition";
import * as TanStackSource from "@better-code/source-control-tanstack-source/shared/definition";

export { canonicalizePullRequestUrl as canonicalizeGitCafePullRequestUrl } from "@better-code/source-control-gitcafe/shared/definition";

/**
 * GitHub comes first as the client default for unknown hosts. GitCafe, TanStack Source and Origin
 * claim URLs first: GitHub and Forgejo accept the same routes on any hostname. GitLab's `/-/` routes
 * claim before GitHub's, which a nested project path can also match. TanStack Source is a
 * private beta: every reader knows its URLs, and only a server with its flag on offers the forge.
 */
export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry(
  [
    GitHub.definition,
    CursorOrigin.definition,
    GitLab.definition,
    GitCafe.definition,
    TanStackSource.definition,
    Forgejo.definition,
    Bitbucket.definition,
    BitbucketServer.definition,
    AzureDevOps.definition,
  ],
  {
    claimChangeRequestUrlsFirst: [
      GitCafe.definition.kind,
      TanStackSource.definition.kind,
      CursorOrigin.definition.kind,
      AzureDevOps.definition.kind,
      GitLab.definition.kind,
      BitbucketServer.definition.kind,
    ],
    recognizeRemotesIn: [
      GitCafe.definition.kind,
      TanStackSource.definition.kind,
      CursorOrigin.definition.kind,
      Forgejo.definition.kind,
      GitHub.definition.kind,
      GitLab.definition.kind,
      AzureDevOps.definition.kind,
      // Before Bitbucket, which also claims self-hosted names but speaks only Cloud's API.
      BitbucketServer.definition.kind,
      Bitbucket.definition.kind,
    ],
  },
);
