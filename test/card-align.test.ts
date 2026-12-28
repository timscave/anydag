import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { applyPatch } from "@/board/patch";
import { parseBoard } from "@/board/parseBoard";
import { alignShown } from "@/edit/build";
import { MarkdownItem } from "@/render/MarkdownItem";

/** `align=` on a card of text: where its words stand (#1247). */

const card = (attrs = "", body = "Hello.", word = "md") => `\`\`\`${word} {#m x=0 y=0${attrs}}\n${body}\n\`\`\`\n`;
const read = (text: string) => parseBoard("t", text);
const itemOf = (text: string) => read(text).items[0]!;
const CHOICES = ["left", "center", "right"] as const;

describe("reading align= on a card's fence", () => {
  it.each(CHOICES)("reads %s on an md and a note fence, clean", (to) => {
    for (const word of ["md", "note"]) {
      const b = read(card(` align=${to}`, "Hello.", word));
      expect(b.items[0]!.align).toBe(to);
      expect(b.errors).toEqual([]);
    }
  });

  it("is absent when the fence does not say it", () => {
    expect(itemOf(card()).align).toBeUndefined();
    expect(alignShown(itemOf(card()))).toBe("left");
  });

  it("warns at the value's column, names the near one, and still has the card", () => {
    const text = card(" align=centre");
    const b = read(text);
    expect(b.items).toHaveLength(1);
    expect(b.items[0]!.align).toBeUndefined();
    expect(b.errors).toMatchObject([{ line: 1, code: "WB_BAD_ALIGN", severity: "warn" }]);
    expect(text.slice(b.errors[0]!.col! - 1)).toMatch(/^centre/);
    expect(b.errors[0]!.message).toContain("Did you mean `center`?");
  });

  it("warns for a bare word, a number and a quoted value without a crash", () => {
    for (const bad of [" align", " align=3", ' align="the middle"', ' align=""'])
      expect(
        read(card(bad)).errors.map((e) => e.code),
        bad,
      ).toEqual(["WB_BAD_ALIGN"]);
  });

  it("leaves the layout's key alone: it moves words, not the box", () => {
    expect(itemOf(card(" align=right")).hash).toBe(itemOf(card()).hash);
  });
});

describe("a card's alignment, shown and written", () => {
  it("is not offered for a card that only places a document, nor for a diagram", () => {
    expect(alignShown(itemOf(card("", "![Plan](dag:0123456789)")))).toBeNull();
    expect(alignShown(itemOf(card("", "![Plan](dag:0123456789)\n\nand words")))).toBe("left");
    expect(alignShown(itemOf("```arch {#a}\nservice s\n```\n"))).toBeNull();
  });

  it.each(CHOICES)("writes %s on the fence and nothing else", (to) => {
    const text = `---\ntitle: T\n---\n\n${card(" hue=teal", "Hello.\n\n*  kept   as is")}\ntail\n`;
    const r = applyPatch(text, [{ id: "m", attrs: { align: to } }]);
    expect(r).toEqual({ ok: true, text: text.replace("hue=teal", `hue=teal align=${to}`) });
  });

  it("is drawn only when the fence says it", () => {
    const html = (attrs: string) => renderToStaticMarkup(createElement(MarkdownItem, { item: itemOf(card(attrs)) }));
    expect(html(" align=center")).toContain('data-dag-align="center"');
    expect(html("")).not.toContain("data-dag-align");
  });
});
