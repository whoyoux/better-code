import * as HostProcess from "@better-code/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { generatedWindowsShimTarget, windowsShimTarget } from "../cloud/pinnedRuntime.ts";

export class CliUpdateError extends Schema.TaggedError<CliUpdateError>()("CliUpdateError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason;
  }
}

/** Windows executables see their own path, so locate the installer shim by matching its target. */
export const findWindowsShim = Effect.fn("cli.update.find_windows_shim")(function* (
  executablePath: string,
  versionsDir?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const candidates = [
    ...(environment["BETTERCODE_INSTALL_BIN_DIR"]
      ? [environment["BETTERCODE_INSTALL_BIN_DIR"]]
      : []),
    ...(environment["PATH"] ?? environment["Path"] ?? "").split(";"),
  ]
    .filter((entry) => entry.trim().length > 0)
    .map((directory) => ({
      shimPath: path.join(directory, "better.cmd"),
      parseTarget: windowsShimTarget,
    }));
  if (versionsDir !== undefined) {
    const recorded = yield* fs
      .readFileString(path.join(path.dirname(versionsDir), "launchers"))
      .pipe(Effect.orElseSucceed(() => ""));
    for (const shimPath of recorded.split(/\r?\n/)) {
      if (path.isAbsolute(shimPath) && path.basename(shimPath).toLowerCase() === "better.cmd") {
        candidates.push({ shimPath, parseTarget: generatedWindowsShimTarget });
      }
    }
  }
  for (const { shimPath, parseTarget } of candidates) {
    const contents = yield* fs.readFileString(shimPath).pipe(Effect.option);
    if (Option.isNone(contents)) continue;
    const target = parseTarget(contents.value);
    if (
      target !== undefined &&
      path.resolve(target).toLowerCase() === path.resolve(executablePath).toLowerCase()
    ) {
      return shimPath;
    }
  }
  return undefined;
});
