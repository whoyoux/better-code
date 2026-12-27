import type { FactoryFinding } from "@better-code/contracts";
import { T, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { FACTORY_DIFFICULTY_LABELS } from "./factoryCopy";
import type { SendFactoryCommand } from "./factoryState";
import { FACTORY_DIFFICULTIES } from "./FactoryTaskForm";

/** What a reviewer pointed out, and what became of it. */
export function FactoryFindings({
  findings,
  canCommand,
  send,
  onOpenFile,
}: {
  readonly findings: ReadonlyArray<FactoryFinding>;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
  readonly onOpenFile: ((file: string, line: number | null) => void) | null;
}) {
  const messages = useMessages();
  return (
    <ul className="divide-y">
      {findings.map((finding) => {
        const place = finding.line === null ? finding.file : `${finding.file}:${finding.line}`;
        return (
          <li key={finding.number} className="space-y-1 py-2 text-sm">
            <div className="flex items-baseline gap-2 text-xs">
              {onOpenFile === null ? (
                <code className="min-w-0 truncate">{place}</code>
              ) : (
                <button
                  type="button"
                  className="min-w-0 cursor-pointer truncate rounded-sm font-mono underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => onOpenFile(finding.file, finding.line)}
                >
                  {place}
                </button>
              )}
              <span
                className={cn(
                  "ms-auto shrink-0 text-muted-foreground",
                  finding.status === "fixed" && "text-success-foreground",
                  finding.status === "open" &&
                    finding.severity === "blocking" &&
                    "text-warning-foreground",
                )}
              >
                <FindingState finding={finding} />
              </span>
            </div>
            <p className="wrap-anywhere">{finding.text}</p>
            {finding.status === "open" && canCommand ? (
              <div className="flex gap-1">
                <Menu>
                  <MenuTrigger render={<Button size="xs" variant="outline" />}>
                    <T>Make it a task</T>
                    <ChevronDownIcon />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    {FACTORY_DIFFICULTIES.map((difficulty) => (
                      <MenuItem
                        key={difficulty}
                        onClick={() =>
                          void send({
                            type: "finding.convert",
                            findingNumber: finding.number,
                            difficulty,
                          })
                        }
                      >
                        {messages(FACTORY_DIFFICULTY_LABELS[difficulty])}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void send({ type: "finding.dismiss", findingNumber: finding.number })
                  }
                >
                  <T context="dismiss a code review comment">Dismiss</T>
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function FindingState({ finding }: { readonly finding: FactoryFinding }) {
  if (finding.status === "fixed") return <T context="state of a code review comment">Fixed</T>;
  if (finding.status === "dismissed") {
    return <T context="state of a code review comment">Dismissed</T>;
  }
  if (finding.status === "converted") {
    return <T context="state of a code review comment">Now a task</T>;
  }
  return finding.severity === "blocking" ? (
    <T context="severity of a code review comment">Must be fixed</T>
  ) : (
    <T context="severity of a code review comment">Minor</T>
  );
}
