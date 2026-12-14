import type { VcsStatusLocalResult, VcsWorkingTreeFileStatus } from "@better-code/contracts";
import type { GitStatus, GitStatusEntry } from "@pierre/trees";

// The tree lists what is on disk, so a deleted file has no row. A conflict shows as a change.
const TREE_STATUS: Record<VcsWorkingTreeFileStatus, GitStatus | null> = {
  added: "added",
  modified: "modified",
  deleted: null,
  renamed: "renamed",
  untracked: "untracked",
  conflicted: "modified",
};

const slashed = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");

/**
 * Git reports paths from the repository root; the Files tree lists them from the project folder,
 * which can sit inside the repository. Files outside the folder are left out. Git names only the
 * top of a new folder, so its loaded rows (`treePaths`) are marked untracked too.
 */
export function fileTreeGitStatus(
  cwd: string,
  workingTree: VcsStatusLocalResult["workingTree"] | undefined,
  treePaths: ReadonlyArray<string> = [],
): ReadonlyArray<GitStatusEntry> {
  if (!workingTree?.rootPath) return [];
  const root = slashed(workingTree.rootPath);
  const folder = slashed(cwd);
  const prefix =
    folder === root ? "" : folder.startsWith(`${root}/`) ? folder.slice(root.length + 1) : null;
  if (prefix === null) return [];
  const entries: GitStatusEntry[] = [];
  for (const file of workingTree.files) {
    const status = TREE_STATUS[file.status ?? "modified"];
    if (status === null) continue;
    let path = file.path;
    if (prefix) {
      if (!path.startsWith(`${prefix}/`)) continue;
      path = path.slice(prefix.length + 1);
    }
    if (path.length === 0 || path === "/") continue;
    entries.push({ path, status });
    if (status === "untracked" && path.endsWith("/")) {
      for (const inner of treePaths) {
        if (inner.length > path.length && inner.startsWith(path))
          entries.push({ path: inner, status });
      }
    }
  }
  return entries;
}
