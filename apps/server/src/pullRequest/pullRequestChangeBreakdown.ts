import type { PullRequestChangeBreakdown } from "@better-code/contracts";
import { summarizeChangedFiles } from "@better-code/shared/changedFileKind";
import type { ProviderFileStats } from "@better-code/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
