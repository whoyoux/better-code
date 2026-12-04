import { AgentFeedbackKind, AgentFeedbackTrace } from "@nowo-code-xd/contracts";
import { resolveNowoMcpToolId } from "@nowo-code-xd/shared/nowoMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({ description: "Nowo tool name, `nowo` command, or `general`." }),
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

/** What `nowo_feedback` answers: the report, with only the size of what its trace attached. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `nowo_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Nowo Code under Settings > Labs, then try again.";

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
// Reports from no turn, such as `nowo feedback`, have no turn to count in.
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

/** The MCP client label `nowo feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "nowo feedback cli";

/** Listed `nowo` command paths a report may name. A CLI test keeps this in step with binCli. */
export const NOWO_CLI_COMMANDS: ReadonlyArray<string> = [
  "nowo",
  "nowo help",
  "nowo serve",
  "nowo app",
  "nowo pair",
  "nowo auth",
  "nowo auth connect-device",
  "nowo auth connect-device approve",
  "nowo auth connect-device list",
  "nowo auth connect-device revoke",
  "nowo auth pairing",
  "nowo auth pairing create",
  "nowo auth pairing list",
  "nowo auth pairing revoke",
  "nowo auth session",
  "nowo auth session issue",
  "nowo auth session list",
  "nowo auth session revoke",
  "nowo environment",
  "nowo environment link",
  "nowo environment list",
  "nowo environment unlink",
  "nowo browser",
  "nowo browser setup",
  "nowo project",
  "nowo project add",
  "nowo project remove",
  "nowo project rename",
  "nowo thread",
  "nowo thread list",
  "nowo thread start",
  "nowo thread send",
  "nowo thread show",
  "nowo feedback",
  "nowo feedback list",
  "nowo workflow",
  "nowo workflow start",
  "nowo workflow list",
  "nowo workflow show",
  "nowo workflow resume",
  "nowo workflow cancel",
  "nowo workflow signal",
  "nowo workflow withdraw",
  "nowo workflow questions",
  "nowo workflow hooks",
  "nowo workflow store",
  "nowo workflow store list",
  "nowo workflow store set",
  "nowo workflow store delete",
  "nowo up",
  "nowo status",
  "nowo service",
  "nowo service install",
  "nowo service restart",
  "nowo service uninstall",
  "nowo service status",
  "nowo service protect",
  "nowo update",
  "nowo install",
  "nowo uninstall",
  "nowo theme",
  "nowo theme set",
  "nowo theme clear",
  "nowo theme show",
  "nowo trace",
  "nowo trace summary",
  "nowo doctor",
  "nowo policy",
  "nowo policy show",
  "nowo policy check",
  "nowo policy templates",
  "nowo policy settings",
  "nowo triage",
  "nowo connect",
  "nowo connect link",
  "nowo connect login",
  "nowo connect logout",
  "nowo connect publish",
  "nowo connect status",
  "nowo connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `nowo-code-direct` for Nowo tools it keeps out of Code Mode.
const NOWO_PREFIX = /^(?:mcp__nowo[-_]?code(?:[-_]direct)?__|nowo[-_]?code(?:[-_]direct)?[.:/])/iu;

/** The bare name of a registered Nowo tool however a provider prefixed it, else undefined. */
export const resolveNowoToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveNowoMcpToolId(name) ?? name.replace(NOWO_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `nowo-code-<thread>_`, underscores and all: the longest name wins.
  if (!/^nowo-code-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a Nowo tool, a `nowo` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (NOWO_CLI_COMMANDS.includes(subject)) return subject;
  return resolveNowoToolName(subject, toolNames) ?? "general";
};
