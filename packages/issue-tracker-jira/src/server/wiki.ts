/**
 * Jira Server and Data Center keep descriptions and comments in wiki markup, not ADF. Reads turn
 * the common markup into markdown and leave the rest as written; writes go markdown → ADF → wiki,
 * so both Jiras share one markdown parser.
 */
import { type AdfNode, markdownToAdf } from "./adf.ts";

const ATTACHMENT = "*(attachment, open in Jira to view)*";

/** Inline markup on text outside `{{code}}` spans. */
function inlineToMarkdown(text: string): string {
  const edge = String.raw`(^|[\s(\[{>.,;:!?"'])`;
  const after = String.raw`(?=$|[\s)\]}<.,;:!?"'])`;
  // Unicode patterns refuse a needless escape, so only `*` and `+` are escaped outside the class.
  const span = (mark: "*" | "_" | "-" | "+") => {
    const outside = mark === "*" || mark === "+" ? `\\${mark}` : mark;
    return new RegExp(`${edge}${outside}(\\S(?:[^${mark}\\n]*\\S)?)${outside}${after}`, "gu");
  };
  return (
    text
      .replace(
        /\[([^|\]\n]+)\|([^\]\n]+)\]/gu,
        (_whole, label: string, url: string) => `[${label.trim()}](${url.trim()})`,
      )
      .replace(/\[((?:https?|mailto):[^\]\s]+)\]/gu, "<$1>")
      .replace(span("*"), "$1**$2**")
      .replace(span("_"), "$1*$2*")
      .replace(span("-"), "$1~~$2~~")
      .replace(span("+"), "$1$2")
      // After the marks, so a placeholder's own asterisks are not read as markup.
      .replace(/!([^\s!|][^!|\n]*)(?:\|[^!\n]*)?!/gu, (_whole, source: string) =>
        /^https?:\/\//u.test(source) ? `![](${source})` : ATTACHMENT,
      )
      .replace(/\[~([^\]\n]+)\]/gu, "@$1")
      .replace(/\[\^([^\]\n]+)\]/gu, ATTACHMENT)
      .replace(/\\\\/gu, "  \n")
      .replace(/\\([*_\-{}[\]|!^~+#])/gu, "$1")
  );
}

function inline(text: string): string {
  return text
    .split(/(\{\{.+?\}\})/u)
    .map((part) =>
      part.startsWith("{{") && part.endsWith("}}") && part.length > 4
        ? `\`${part.slice(2, -2)}\``
        : inlineToMarkdown(part),
    )
    .join("");
}

const tableCells = (line: string, separator: string) =>
  line
    .slice(separator.length, line.endsWith(separator) ? -separator.length : undefined)
    .split(separator)
    .map((cell) => inline(cell.trim()).replaceAll("|", "\\|"));

export function wikiToMarkdown(value: unknown): string {
  if (typeof value !== "string") return "";
  const out: string[] = [];
  const lines = value.replace(/\r\n?/gu, "\n").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const block = /^\s*\{(code|noformat)(?::([^}]*))?\}(.*)$/u.exec(line);
    if (block !== null) {
      const [, kind, options, rest] = block;
      const language =
        kind === "code"
          ? (options ?? "")
              .split("|")
              .find((option) => !option.includes("="))
              ?.trim()
          : "";
      const body: string[] = [];
      const close = `{${kind}}`;
      let current = rest ?? "";
      while (!current.includes(close) && index < lines.length - 1) {
        if (current.length > 0 || body.length > 0) body.push(current);
        index += 1;
        current = lines[index]!;
      }
      const ending = current.split(close)[0] ?? "";
      if (ending.length > 0) body.push(ending);
      const fence = body.some((text) => text.startsWith("```")) ? "````" : "```";
      out.push(`${fence}${language ?? ""}`, ...body, fence);
      continue;
    }
    if (/^\s*\{quote\}\s*$/u.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length - 1 && !/^\s*\{quote\}\s*$/u.test(lines[index + 1]!)) {
        index += 1;
        quoted.push(lines[index]!);
      }
      index += 1;
      out.push(
        wikiToMarkdown(quoted.join("\n"))
          .split("\n")
          .map((text) => (text.length === 0 ? ">" : `> ${text}`))
          .join("\n"),
      );
      continue;
    }
    const heading = /^\s*h([1-6])\.\s+(.*)$/u.exec(line);
    if (heading !== null) {
      out.push(`${"#".repeat(Number(heading[1]))} ${inline(heading[2]!)}`);
      continue;
    }
    const quote = /^\s*bq\.\s+(.*)$/u.exec(line);
    if (quote !== null) {
      out.push(`> ${inline(quote[1]!)}`);
      continue;
    }
    if (/^\s*-{4,}\s*$/u.test(line)) {
      out.push("---");
      continue;
    }
    const item = /^\s*([*#-]+)\s+(.*)$/u.exec(line);
    if (item !== null && !(item[1]!.length === 1 && item[1] === "-" && /-$/u.test(item[2]!))) {
      const markers = item[1]!;
      const marker = markers.endsWith("#") ? "1." : "-";
      out.push(`${"  ".repeat(markers.length - 1)}${marker} ${inline(item[2]!)}`);
      continue;
    }
    if (/^\s*\|\|/u.test(line)) {
      const cells = tableCells(line.trim(), "||");
      out.push(`| ${cells.join(" | ")} |`, `|${" --- |".repeat(cells.length)}`);
      continue;
    }
    if (/^\s*\|/u.test(line)) {
      out.push(`| ${tableCells(line.trim(), "|").join(" | ")} |`);
      continue;
    }
    out.push(inline(line));
  }
  return out
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/**
 * Markup a rewrite from markdown would drop: macros other than code and quotes, colors, images,
 * attachments and mentions.
 */
export function wikiHasUnwritableContent(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return (
    /\{(?!(?:code|noformat|quote)[:}])[a-z]+[:}]/iu.test(value) ||
    /![^\s!|][^!|\n]*(?:\|[^!\n]*)?!/u.test(value) ||
    /\[[~^]/u.test(value)
  );
}

const children = (node: AdfNode): ReadonlyArray<AdfNode> => node.content ?? [];

/** Characters wiki markup reads as markup; a leading hyphen could open a list or strike. */
const escapeText = (text: string) =>
  text.replace(/[*_{}[\]|!^~+\\]/gu, "\\$&").replace(/(^|\s)-(?=\S)/gu, "$1\\-");

function inlineWiki(node: AdfNode): string {
  if (node.type === "hardBreak") return "\n";
  if (node.type !== "text") return children(node).map(inlineWiki).join("");
  const marks = node.marks ?? [];
  const code = marks.some((mark) => mark.type === "code");
  let text = code ? `{{${node.text ?? ""}}}` : escapeText(node.text ?? "");
  for (const mark of marks) {
    if (mark.type === "strong") text = `*${text}*`;
    else if (mark.type === "em") text = `_${text}_`;
    else if (mark.type === "strike") text = `-${text}-`;
  }
  const link = marks.find((mark) => mark.type === "link");
  const href = typeof link?.attrs?.["href"] === "string" ? link.attrs["href"] : null;
  if (href !== null && href.length > 0) {
    return text === escapeText(href) ? `[${href}]` : `[${text}|${href}]`;
  }
  return text;
}

const inlines = (node: AdfNode) => children(node).map(inlineWiki).join("");

function listWiki(node: AdfNode, prefix: string): string {
  return children(node)
    .map((item) => {
      if (item.type === "taskItem") {
        return `${prefix} ${item.attrs?.["state"] === "DONE" ? "[x]" : "[ ]"} ${inlines(item)}`;
      }
      const lines: string[] = [];
      const text: string[] = [];
      for (const child of children(item)) {
        if (child.type === "bulletList") lines.push(listWiki(child, `${prefix}*`));
        else if (child.type === "orderedList") lines.push(listWiki(child, `${prefix}#`));
        else text.push(blockWiki(child));
      }
      return [`${prefix} ${text.join(" \\\\ ")}`, ...lines].join("\n");
    })
    .join("\n");
}

function blockWiki(node: AdfNode): string {
  switch (node.type) {
    case "heading":
      return `h${Number(node.attrs?.["level"] ?? 1)}. ${inlines(node)}`;
    case "bulletList":
    case "taskList":
      return listWiki(node, "*");
    case "orderedList":
      return listWiki(node, "#");
    case "codeBlock": {
      const language = node.attrs?.["language"];
      const open =
        typeof language === "string" && language.length > 0 ? `{code:${language}}` : "{code}";
      return `${open}\n${children(node)
        .map((child) => child.text ?? "")
        .join("")}\n{code}`;
    }
    case "blockquote":
      return `{quote}\n${children(node).map(blockWiki).join("\n\n")}\n{quote}`;
    case "rule":
      return "----";
    case "table":
      return children(node)
        .map((row) => {
          const header = children(row).every((cell) => cell.type === "tableHeader");
          const separator = header ? "||" : "|";
          const cells = children(row).map((cell) => children(cell).map(inlines).join(" "));
          return `${separator}${cells.join(separator)}${separator}`;
        })
        .join("\n");
    default:
      return inlines(node);
  }
}

export function markdownToWiki(markdown: string): string {
  return children(markdownToAdf(markdown)).map(blockWiki).join("\n\n");
}
