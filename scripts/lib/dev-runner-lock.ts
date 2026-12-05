// @effect-diagnostics nodeBuiltinImport:off - The supervisor lock is a native SQLite handle held for the runner's lifetime.
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export class DevRunnerStateDirInUseError extends Schema.TaggedError<DevRunnerStateDirInUseError>()(
  "DevRunnerStateDirInUseError",
  { stateDir: Schema.String, owner: Schema.String },
) {
  override get message(): string {
    return `Another dev runner already uses ${this.stateDir} (${this.owner}). Stop it, or pass --home-dir to use a separate Better home.`;
  }
}

export class DevRunnerLockError extends Schema.TaggedError<DevRunnerLockError>()(
  "DevRunnerLockError",
  { stateDir: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not lock ${this.stateDir} for this dev runner.`;
  }
}

const isSqliteBusy = (cause: unknown) =>
  cause instanceof Error &&
  (("errcode" in cause && cause.errcode === 5) ||
    ("code" in cause && cause.code === "SQLITE_BUSY"));

/**
 * One dev runner per state directory: its server restarts on every file change,
 * and the server's own ownership lock would hand the directory to whichever
 * runner restarts first. The OS releases this lock when the runner exits.
 */
export const acquireDevRunnerLock = Effect.fn("dev-runner.acquireDevRunnerLock")(function* (
  stateDir: string,
  owner: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ownerPath = path.join(stateDir, "dev-runner-owner.txt");
  yield* fs
    .makeDirectory(stateDir, { recursive: true })
    .pipe(Effect.mapError((cause) => new DevRunnerLockError({ stateDir, cause })));
  const opened = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const db = new NodeSqlite.DatabaseSync(path.join(stateDir, "dev-runner.sqlite"));
        try {
          db.exec("BEGIN EXCLUSIVE;");
          return { db, busy: false };
        } catch (cause) {
          db.close();
          if (isSqliteBusy(cause)) return { db: undefined, busy: true };
          throw cause;
        }
      },
      catch: (cause) => new DevRunnerLockError({ stateDir, cause }),
    }),
    ({ db }) => Effect.sync(() => db?.close()),
  );
  if (opened.busy) {
    const recorded = yield* fs.readFileString(ownerPath).pipe(Effect.orElseSucceed(() => ""));
    return yield* new DevRunnerStateDirInUseError({
      stateDir,
      owner: recorded.trim() || "owner unknown",
    });
  }
  yield* fs
    .writeFileString(ownerPath, owner)
    .pipe(Effect.mapError((cause) => new DevRunnerLockError({ stateDir, cause })));
});

export const formatDevRunnerOwner = (input: {
  readonly pid: number;
  readonly mode: string;
  readonly serverPort: string | undefined;
  readonly webPort: string | undefined;
}) =>
  `pid ${String(input.pid)}, ${input.mode}, server port ${String(input.serverPort)}, web port ${String(input.webPort)}`;

/**
 * The server port of the dev runner holding stateDir's lock. `dev:server` moves off a busy
 * default port, so a separate `dev:web` must follow it rather than recompute the default.
 */
export const findRunningDevServerPort = Effect.fn("dev-runner.findRunningDevServerPort")(function* (
  stateDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lockPath = path.join(stateDir, "dev-runner.sqlite");
  if (!(yield* fs.exists(lockPath).pipe(Effect.orElseSucceed(() => false)))) {
    return Option.none<number>();
  }
  // An unreadable lock falls back to the default port, as a free one does.
  const held = yield* Effect.try({
    try: () => {
      const db = new NodeSqlite.DatabaseSync(lockPath);
      try {
        db.exec("BEGIN EXCLUSIVE;");
        db.exec("ROLLBACK;");
        return false;
      } catch (cause) {
        if (isSqliteBusy(cause)) return true;
        throw cause;
      } finally {
        db.close();
      }
    },
    catch: (cause) => new DevRunnerLockError({ stateDir, cause }),
  }).pipe(Effect.orElseSucceed(() => false));
  if (!held) return Option.none<number>();
  const owner = yield* fs
    .readFileString(path.join(stateDir, "dev-runner-owner.txt"))
    .pipe(Effect.orElseSucceed(() => ""));
  const port = /server port (\d+)/.exec(owner)?.[1];
  return port === undefined ? Option.none<number>() : Option.some(Number(port));
});
