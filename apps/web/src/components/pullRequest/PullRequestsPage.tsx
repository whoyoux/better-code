import { Navigate, useNavigate, useSearch } from "@tanstack/react-router";
import { isElectron } from "~/env";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { SidebarInset } from "../ui/sidebar";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

export function PullRequestsPage() {
  const search = useSearch({ from: "/_chat/pull-requests" });
  const navigate = useNavigate({ from: "/pull-requests" });
  const {
    selectedEnvironmentId,
    selectedProjectId,
    selectedHost,
    repository,
    number,
    selectedUrl,
  } = search;
  if (!selectedEnvironmentId || !selectedProjectId || !repository || !number) {
    return <Navigate to="/" replace />;
  }
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <PullRequestDetailPanel
        key={JSON.stringify([
          selectedEnvironmentId,
          selectedProjectId,
          selectedHost,
          repository,
          number,
        ])}
        environmentId={selectedEnvironmentId}
        reference={{
          projectId: selectedProjectId,
          repository,
          number,
          ...(selectedHost ? { host: selectedHost } : {}),
        }}
        getShortcutContext={getShortcutContext}
        shortcutsEnabled
        tabOnPage
        revealUrl={selectedUrl}
        onRevealSettled={(url) => {
          void navigate({
            replace: true,
            search: (previous) =>
              previous.selectedUrl === url ? { ...previous, selectedUrl: undefined } : previous,
          });
        }}
        onSelectPullRequest={(ref) => {
          void navigate({
            search: {
              involvement: "all",
              state: "all",
              selectedEnvironmentId,
              selectedProjectId: ref.projectId,
              selectedHost: ref.host,
              repository: ref.repository,
              number: ref.number,
            },
          });
        }}
      />
    </SidebarInset>
  );
}
