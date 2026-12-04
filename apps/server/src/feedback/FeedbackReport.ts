import { AgentFeedbackKind, AgentFeedbackTrace } from "@better-code/contracts";
import { resolveBetterMcpToolId } from "@better-code/shared/betterMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "Better tool name, `better` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

/** What `better_feedback` answers: the report, with only the size of what its trace attached. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `better_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Better Code under Settings > Labs, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `better feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `better feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "better feedback cli";

/** Listed `better` command paths a report may name. A CLI test keeps this in step with binCli. */
export const BETTER_CLI_COMMANDS: ReadonlyArray<string> = [
  "better",
  "better help",
  "better serve",
  "better app",
  "better pair",
  "better auth",
  "better auth connect-device",
  "better auth connect-device approve",
  "better auth connect-device list",
  "better auth connect-device revoke",
  "better auth pairing",
  "better auth pairing create",
  "better auth pairing list",
  "better auth pairing revoke",
  "better auth session",
  "better auth session issue",
  "better auth session list",
  "better auth session revoke",
  "better environment",
  "better environment link",
  "better environment list",
  "better environment unlink",
  "better browser",
  "better browser setup",
  "better project",
  "better project add",
  "better project remove",
  "better project rename",
  "better thread",
  "better thread list",
  "better thread start",
  "better thread send",
  "better thread show",
  "better feedback",
  "better feedback list",
  "better workflow",
  "better workflow start",
  "better workflow list",
  "better workflow show",
  "better workflow resume",
  "better workflow cancel",
  "better workflow signal",
  "better workflow withdraw",
  "better workflow questions",
  "better workflow hooks",
  "better workflow store",
  "better workflow store list",
  "better workflow store set",
  "better workflow store delete",
  "better up",
  "better status",
  "better service",
  "better service install",
  "better service restart",
  "better service uninstall",
  "better service status",
  "better service protect",
  "better update",
  "better install",
  "better uninstall",
  "better theme",
  "better theme set",
  "better theme clear",
  "better theme show",
  "better trace",
  "better trace summary",
  "better doctor",
  "better policy",
  "better policy show",
  "better policy check",
  "better policy templates",
  "better policy settings",
  "better triage",
  "better connect",
  "better connect link",
  "better connect login",
  "better connect logout",
  "better connect publish",
  "better connect status",
  "better connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `better-code-direct` for Better tools it keeps out of Code Mode.
const BETTER_PREFIX =
  /^(?:mcp__better[-_]?code(?:[-_]direct)?__|better[-_]?code(?:[-_]direct)?[.:/])/iu;

/** The bare name of a registered Better tool however a provider prefixed it, else undefined. */
export const resolveBetterToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveBetterMcpToolId(name) ?? name.replace(BETTER_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `better-code-<thread>_`, underscores and all: the longest name wins.
  if (!/^better-code-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a Better tool, a `better` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (BETTER_CLI_COMMANDS.includes(subject)) return subject;
  return resolveBetterToolName(subject, toolNames) ?? "general";
};
