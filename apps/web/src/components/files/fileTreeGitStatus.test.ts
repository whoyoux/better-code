import { describe, expect, it } from "vite-plus/test";

import { fileTreeGitStatus } from "./fileTreeGitStatus";

const workingTree = (rootPath: string | undefined) => ({
  ...(rootPath ? { rootPath } : {}),
  insertions: 0,
  deletions: 0,
  files: [
    { path: "apps/web/src/Button.tsx", insertions: 2, deletions: 1, status: "modified" as const },
    { path: "apps/web/src/Card.tsx", insertions: 9, deletions: 0, status: "added" as const },
    { path: "apps/web/src/old.ts", insertions: 0, deletions: 4, status: "deleted" as const },
    { path: "apps/web/fresh/", insertions: 0, deletions: 0, status: "untracked" as const },
    { path: "apps/web/src/both.ts", insertions: 0, deletions: 0, status: "conflicted" as const },
    { path: "README.md", insertions: 1, deletions: 0 },
  ],
});

describe("fileTreeGitStatus", () => {
  it("colors changed files and leaves deleted ones out", () => {
    expect(fileTreeGitStatus("/repo", workingTree("/repo"))).toEqual([
      { path: "apps/web/src/Button.tsx", status: "modified" },
      { path: "apps/web/src/Card.tsx", status: "added" },
      { path: "apps/web/fresh/", status: "untracked" },
      { path: "apps/web/src/both.ts", status: "modified" },
      { path: "README.md", status: "modified" },
    ]);
  });

  it("lists a project folder inside the repository from that folder", () => {
    expect(fileTreeGitStatus("C:\\repo\\apps\\web", workingTree("C:\\repo"))).toEqual([
      { path: "src/Button.tsx", status: "modified" },
      { path: "src/Card.tsx", status: "added" },
      { path: "fresh/", status: "untracked" },
      { path: "src/both.ts", status: "modified" },
    ]);
  });

  it("marks the loaded contents of a new folder as untracked", () => {
    expect(
      fileTreeGitStatus("/repo/apps/web", workingTree("/repo"), [
        "fresh/",
        "fresh/a.ts",
        "fresh/deep/",
        "fresh-other.ts",
        "src/",
      ]).filter((entry) => entry.status === "untracked"),
    ).toEqual([
      { path: "fresh/", status: "untracked" },
      { path: "fresh/a.ts", status: "untracked" },
      { path: "fresh/deep/", status: "untracked" },
    ]);
  });

  it("shows nothing when the folder is not inside the repository", () => {
    expect(fileTreeGitStatus("/elsewhere", workingTree("/repo"))).toEqual([]);
    expect(fileTreeGitStatus("/repo", workingTree(undefined))).toEqual([]);
    expect(fileTreeGitStatus("/repo-two", workingTree("/repo"))).toEqual([]);
  });
});
