import {
  CalendarArrowDownIcon,
  CalendarArrowUpIcon,
  ClockIcon,
  ListChecksIcon,
  Maximize2Icon,
  Minimize2Icon,
  UserLockIcon,
} from "lucide-react";
import { msg, type Msg } from "gt-react";

import type { MessageResolver, Unresolved } from "~/i18n/messages";

import type { PullRequestListSort } from "./pullRequestListPreferences";

export const SORT_OPTIONS = [
  { value: "ready", label: msg("Merge readiness"), Icon: ListChecksIcon },
  { value: "blocked", label: msg("Blocked on me"), Icon: UserLockIcon },
  { value: "updated", label: msg("Recently updated"), Icon: ClockIcon },
  { value: "newest", label: msg("Newest shown"), Icon: CalendarArrowDownIcon },
  { value: "oldest", label: msg("Oldest shown"), Icon: CalendarArrowUpIcon },
  { value: "largest", label: msg("Largest shown"), Icon: Maximize2Icon },
  { value: "smallest", label: msg("Smallest shown"), Icon: Minimize2Icon },
] as const satisfies ReadonlyArray<
  Unresolved<{ value: PullRequestListSort; label: string; Icon: typeof ClockIcon }>
>;

/** Static option tables hold `msg()` labels; components resolve them with `useMessages()`. */
export function resolveFilterOptions<Option extends { readonly label: string | Msg }>(
  options: ReadonlyArray<Option>,
  resolve: MessageResolver,
): (Omit<Option, "label"> & { readonly label: string })[] {
  return options.map((option) => ({ ...option, label: resolve(option.label) }));
}
