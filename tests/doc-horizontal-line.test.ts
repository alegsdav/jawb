import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { docExtensions } from "@/lib/doc/extensions";
import type { DocJSON } from "@/lib/doc/types";

type Block = Record<string, unknown>;

const para = (id: string, text: string): Block => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const item = (id: string, text: string, ...nested: Block[]): Block => ({ type: "listItem", content: [para(id, text), ...nested] });
const bullets = (...items: Block[]): Block => ({ type: "bulletList", content: items });
const numbered = (start: number | undefined, ...items: Block[]): Block => ({
  type: "orderedList",
  ...(start === undefined ? {} : { attrs: { start } }),
  content: items,
});

function editorWith(...blocks: Block[]): Editor {
  return new Editor({ extensions: docExtensions, content: { type: "doc", content: blocks } as DocJSON });
}

function caretIn(editor: Editor, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === text) at = pos + 1;
    return at < 0;
  });
  editor.commands.setTextSelection(at);
}

function shape(doc: PMNode): string[] {
  const out: string[] = [];
  doc.forEach((node) => {
    if (node.type.name === "paragraph") {
      out.push(node.attrs.borderBottom ? "line" : `p:${node.textContent}`);
      return;
    }
    const texts: string[] = [];
    node.forEach((li) => texts.push(li.firstChild?.textContent ?? ""));
    const start = node.type.name === "orderedList" ? `@${node.attrs.start ?? 1}` : "";
    out.push(`${node.type.name}${start}[${texts.join(",")}]`);
  });
  return out;
}

const caretParagraphText = (editor: Editor) => editor.state.selection.$from.parent.textContent;
const caretParagraphIsLine = (editor: Editor) => Boolean(editor.state.selection.$from.parent.attrs.borderBottom);

describe("insertHorizontalLine", () => {
  it("outside a list, puts the line and an empty paragraph after the caret's paragraph", () => {
    const editor = editorWith(para("aaaaaaaa", "one"), para("bbbbbbbb", "two"));
    caretIn(editor, "one");
    expect(editor.commands.insertHorizontalLine()).toBe(true);
    expect(shape(editor.state.doc)).toEqual(["p:one", "line", "p:", "p:two"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("inside a list, splits the list after the caret's item", () => {
    const editor = editorWith(bullets(item("aaaaaaaa", "a"), item("bbbbbbbb", "b"), item("cccccccc", "c")));
    caretIn(editor, "b");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]", "line", "p:", "bulletList[c]"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("keeps a numbered list counting on after the line", () => {
    const editor = editorWith(numbered(4, item("aaaaaaaa", "a"), item("bbbbbbbb", "b"), item("cccccccc", "c")));
    caretIn(editor, "a");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["orderedList@4[a]", "line", "p:", "orderedList@5[b,c]"]);
  });

  it("on the last item, leaves no empty list behind", () => {
    const editor = editorWith(bullets(item("aaaaaaaa", "a"), item("bbbbbbbb", "b")), para("cccccccc", "after"));
    caretIn(editor, "b");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]", "line", "p:", "p:after"]);
  });

  it("in a nested item, splits the outer list after the item that holds it", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    caretIn(editor, "a1");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a]", "line", "p:", "bulletList[b]"]);
  });

  it("with the whole document selected, adds the line at the end instead of throwing", () => {
    const editor = editorWith(para("aaaaaaaa", "one"), bullets(item("bbbbbbbb", "b")));
    editor.commands.selectAll();
    expect(editor.commands.insertHorizontalLine()).toBe(true);
    expect(shape(editor.state.doc)).toEqual(["p:one", "bulletList[b]", "line", "p:"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("is one document change, so one undo step removes the line and rejoins the list", () => {
    const editor = editorWith(bullets(item("aaaaaaaa", "a"), item("bbbbbbbb", "b"), item("cccccccc", "c")));
    caretIn(editor, "b");
    let changes = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changes++;
    });
    editor.commands.insertHorizontalLine();
    expect(changes).toBe(1);
  });
});
