import { describe, expect, it } from "@effect/vitest";
import { recognizeRemoteWith } from "@better-code/source-control-core/shared/definition";

import { definition } from "./definition.ts";

describe("Bitbucket Server definition", () => {
  it("recognizes a server by its /scm/ clone path, its SSH port, or its name", () => {
    for (const remote of [
      "https://git.acme.test/scm/eng/web.git",
      "https://git.acme.test/bitbucket/scm/eng/web.git",
      "ssh://git@git.acme.test:7999/eng/web.git",
      "git@bitbucket.acme.test:eng/web.git",
      "https://stash.acme.test/scm/eng/web.git",
    ]) {
      expect(recognizeRemoteWith(definition, remote)?.kind, remote).toBe("bitbucket-server");
    }
    for (const remote of [
      "git@bitbucket.org:acme/web.git",
      "https://github.com/acme/web.git",
      "https://git.acme.test/acme/web.git",
    ]) {
      expect(recognizeRemoteWith(definition, remote), remote).toBeNull();
    }
  });

  it("keys a repository by project and slug, without the /scm/ prefix", () => {
    expect(definition.repositoryKeyFromRemote?.("git.acme.test/scm/ENG/Web.git")).toBe(
      "git.acme.test/eng/web",
    );
    expect(definition.repositoryKeyFromRemote?.("git.acme.test/bitbucket/scm/eng/web")).toBe(
      "git.acme.test/eng/web",
    );
    expect(definition.repositoryKeyFromRemote?.("github.com/acme/web")).toBeNull();
  });

  it("reads and writes pull request and commit pages under any context path", () => {
    const url = new URL(
      "https://git.acme.test/bitbucket/projects/ENG/repos/web/pull-requests/12/overview",
    );
    expect(definition.parseChangeRequestUrl(url)).toEqual({
      host: "git.acme.test",
      repository: "eng/web",
      number: 12,
      repositoryUrl: "https://git.acme.test/bitbucket/projects/ENG/repos/web",
    });
    expect(
      definition.changeRequestUrl({ host: "git.acme.test", repository: "eng/web", number: 12 }),
    ).toBe("https://git.acme.test/projects/ENG/repos/web/pull-requests/12");
    const sha = "a".repeat(40);
    expect(
      definition.parseCommitUrl?.(
        new URL(`https://git.acme.test/projects/ENG/repos/web/commits/${sha}`),
      ),
    ).toEqual({ host: "git.acme.test", repository: "eng/web", sha });
    expect(
      definition.parseChangeRequestUrl(new URL("https://bitbucket.org/acme/web/pull-requests/1")),
    ).toBeNull();
  });
});
