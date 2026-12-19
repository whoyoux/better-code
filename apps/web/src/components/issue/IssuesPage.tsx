import { type EnvironmentId, type ProjectId, IssueTrackerKind } from "@better-code/contracts";
import { Navigate, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { SidebarInset } from "../ui/sidebar";
import { IssueDetailPanel } from "./IssueDetailPanel";
import type { IssueListPreferences } from "./issueListPreferences";

const isIssueTrackerKind = Schema.is(IssueTrackerKind);

export interface IssuesSearch extends IssueListPreferences {
  readonly selectedEnvironmentId?: EnvironmentId | undefined;
  readonly selectedProjectId?: ProjectId | undefined;
  /** Part of the panel tab's identity, so a link reopens the tab a row press opened. */
  readonly selectedHost?: string | undefined;
  readonly tracker?: string | undefined;
  readonly scope?: string | undefined;
  readonly key?: string | undefined;
}

export function IssuesPage() {
  const { selectedEnvironmentId, selectedProjectId, selectedHost, tracker, scope, key } = useSearch(
    { from: "/_chat/issues" },
  );
  if (
    !selectedEnvironmentId ||
    !selectedProjectId ||
    !isIssueTrackerKind(tracker) ||
    !scope ||
    !key
  ) {
    return <Navigate to="/" replace />;
  }
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <IssueDetailPanel
        key={JSON.stringify([
          selectedEnvironmentId,
          selectedProjectId,
          selectedHost,
          tracker,
          scope,
          key,
        ])}
        environmentId={selectedEnvironmentId}
        reference={{
          projectId: selectedProjectId,
          tracker,
          scope,
          key,
          ...(selectedHost ? { host: selectedHost } : {}),
        }}
      />
    </SidebarInset>
  );
}
