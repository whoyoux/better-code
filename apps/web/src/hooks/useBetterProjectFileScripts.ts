import {
  BETTER_PROJECT_FILE_NAME,
  type EnvironmentId,
  type BetterProjectFile,
  type BetterProjectFileScript,
} from "@better-code/contracts";
import { parseBetterProjectFile } from "@better-code/shared/betterProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<BetterProjectFileScript> = [];

export interface BetterProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: BetterProjectFile | null;
  scripts: ReadonlyArray<BetterProjectFileScript>;
  refresh: () => void;
}

export function useBetterProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): BetterProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    BETTER_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseBetterProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
