import type { PullRequestChangeBreakdown } from "@nowo-code-xd/contracts";
import { summarizeChangedFiles } from "@nowo-code-xd/shared/changedFileKind";
import type { ProviderFileStats } from "@nowo-code-xd/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
