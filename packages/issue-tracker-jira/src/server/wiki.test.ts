import { describe, expect, it } from "@effect/vitest";

import { markdownToWiki, wikiHasUnwritableContent, wikiToMarkdown } from "./wiki.ts";

describe("wikiToMarkdown", () => {
  it("reads headings, inline marks, links and lists", () => {
    expect(
      wikiToMarkdown(
        [
          "h2. Steps",
          "Run *fast* and _carefully_, not -sloppily-, with {{npm test}}.",
          "See [the docs|https://docs.test/a] or [https://docs.test/b].",
          "* first",
          "** nested",
          "# one",
          "----",
          "bq. quoted",
        ].join("\n"),
      ),
    ).toBe(
      [
        "## Steps",
        "Run **fast** and *carefully*, not ~~sloppily~~, with `npm test`.",
        "See [the docs](https://docs.test/a) or <https://docs.test/b>.",
        "- first",
        "  - nested",
        "1. one",
        "---",
        "> quoted",
      ].join("\n"),
    );
  });

  it("keeps code verbatim and turns tables, quotes and attachments into markdown", () => {
    expect(
      wikiToMarkdown(
        [
          "{code:typescript}",
          "const a = *b*;",
          "{code}",
          "||Name||State||",
          "|api|_ok_|",
          "{quote}",
          "said *so*",
          "{quote}",
          "!screen.png|thumbnail! by [~jordan]",
        ].join("\n"),
      ),
    ).toBe(
      [
        "```typescript",
        "const a = *b*;",
        "```",
        "| Name | State |",
        "| --- | --- |",
        "| api | *ok* |",
        "> said **so**",
        "*(attachment, open in Jira to view)* by @jordan",
      ].join("\n"),
    );
  });

  it("leaves a hyphenated word and a lone dash item alone", () => {
    expect(wikiToMarkdown("a well-known co-op - fine")).toBe("a well-known co-op - fine");
    expect(wikiToMarkdown(undefined)).toBe("");
  });
});

describe("markdownToWiki", () => {
  it("writes markdown as wiki markup Jira renders the same way", () => {
    expect(
      markdownToWiki(
        [
          "## Plan",
          "",
          "Ship **now** with `vp test`, see [docs](https://docs.test).",
          "",
          "- one",
          "  - two",
          "1. first",
          "",
          "```ts",
          "const x = 1;",
          "```",
          "",
          "| A | B |",
          "| - | - |",
          "| 1 | 2 |",
        ].join("\n"),
      ),
    ).toBe(
      [
        "h2. Plan",
        "",
        "Ship *now* with {{vp test}}, see [docs|https://docs.test].",
        "",
        "* one\n** two",
        "",
        "# first",
        "",
        "{code:ts}\nconst x = 1;\n{code}",
        "",
        "||A||B||\n|1|2|",
      ].join("\n"),
    );
  });

  it("escapes text that would otherwise read as markup", () => {
    expect(markdownToWiki("2 \\* 3 is [not] a {macro} -flag")).toBe(
      "2 \\* 3 is \\[not\\] a \\{macro\\} \\-flag",
    );
  });
});

describe("wikiHasUnwritableContent", () => {
  it("flags macros, images, attachments and mentions but not code or quotes", () => {
    expect(wikiHasUnwritableContent("{panel:title=Note}hi{panel}")).toBe(true);
    expect(wikiHasUnwritableContent("{color:red}hot{color}")).toBe(true);
    expect(wikiHasUnwritableContent("!diagram.png!")).toBe(true);
    expect(wikiHasUnwritableContent("ask [~jordan]")).toBe(true);
    expect(wikiHasUnwritableContent("{code:ts}x{code}\n{quote}y{quote}\nwow!")).toBe(false);
  });
});
