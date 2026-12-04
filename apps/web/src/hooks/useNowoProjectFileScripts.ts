import {
  NOWO_PROJECT_FILE_NAME,
  type EnvironmentId,
  type NowoProjectFile,
  type NowoProjectFileScript,
} from "@nowo-code-xd/contracts";
import { parseNowoProjectFile } from "@nowo-code-xd/shared/nowoProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<NowoProjectFileScript> = [];

export interface NowoProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: NowoProjectFile | null;
  scripts: ReadonlyArray<NowoProjectFileScript>;
  refresh: () => void;
}

export function useNowoProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): NowoProjectFileState {
  const query = useProjectFileQuery(environmentId, cwd ?? "", NOWO_PROJECT_FILE_NAME, cwd !== null);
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
  const file = parseNowoProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
