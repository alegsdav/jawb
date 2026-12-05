import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { history } from "@tiptap/pm/history";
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

function blockShape(node: PMNode): string {
  if (node.type.name === "paragraph") return node.attrs.borderBottom ? "line" : `p:${node.textContent}`;
  const texts: string[] = [];
  node.forEach((li) => texts.push(li.firstChild?.textContent ?? ""));
  const start = node.type.name === "orderedList" ? `@${node.attrs.start ?? 1}` : "";
  return `${node.type.name}${start}[${texts.join(",")}]`;
}

function shape(doc: PMNode): string[] {
  const out: string[] = [];
  doc.forEach((node) => out.push(blockShape(node)));
  return out;
}

function itemShape(item: PMNode): string[] {
  const out: string[] = [];
  item.forEach((node) => out.push(blockShape(node)));
  return out;
}

const lineBlock = (id: string): Block => ({ type: "paragraph", attrs: { id, borderBottom: true } });

function posWhere(editor: Editor, test: (node: PMNode) => boolean): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && test(node)) at = pos;
    return at < 0;
  });
  return at;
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

  it("in a nested item, puts the line inside the parent item after the nested item", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    caretIn(editor, "a1");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual(["p:a", "bulletList[a1]", "line", "p:", "bulletList[a2]"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("in a nested numbered list, keeps counting in the list after the line", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", numbered(2, item("dddddddd", "a1"), item("eeeeeeee", "a2"), item("ffffffff", "a3"))), item("bbbbbbbb", "b")),
    );
    caretIn(editor, "a2");
    editor.commands.insertHorizontalLine();
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual([
      "p:a",
      "orderedList@2[a1,a2]",
      "line",
      "p:",
      "orderedList@4[a3]",
    ]);
  });

  it("with the caret on the last nested item, leaves no empty nested list", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    caretIn(editor, "a2");
    editor.commands.insertHorizontalLine();
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual(["p:a", "bulletList[a1,a2]", "line", "p:"]);
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("two levels deep, splits only the innermost parent item", () => {
    const editor = editorWith(
      bullets(
        item(
          "aaaaaaaa",
          "a",
          bullets(item("dddddddd", "a1", bullets(item("xxxxxxxx", "x1"), item("yyyyyyyy", "x2"))), item("eeeeeeee", "a2")),
        ),
        item("bbbbbbbb", "b"),
      ),
    );
    caretIn(editor, "x1");
    editor.commands.insertHorizontalLine();
    const outer = editor.state.doc.child(0).child(0);
    expect(itemShape(outer)).toEqual(["p:a", "bulletList[a1,a2]"]);
    expect(itemShape(outer.child(1).child(0))).toEqual(["p:a1", "bulletList[x1]", "line", "p:", "bulletList[x2]"]);
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("in a nested item, is one undo step that restores the list", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    editor.registerPlugin(history());
    const before = editor.state.doc.toJSON();
    caretIn(editor, "a1");
    let changes = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changes++;
    });
    editor.commands.insertHorizontalLine();
    expect(changes).toBe(1);
    editor.commands.undo();
    expect(editor.state.doc.toJSON()).toEqual(before);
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

  it("inserting twice from a nested item puts the second line under the first blank paragraph, in the same item", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    caretIn(editor, "a1");
    editor.commands.insertHorizontalLine();
    editor.view.dispatch(editor.state.tr.insertText("foo"));
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual([
      "p:a",
      "bulletList[a1]",
      "line",
      "p:foo",
      "line",
      "p:",
      "bulletList[a2]",
    ]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("with the caret on a line inside a nested parent item, adds the line inside that item", () => {
    const editor = editorWith(
      bullets(
        item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2")), lineBlock("llllllll")),
        item("bbbbbbbb", "b"),
      ),
    );
    editor.commands.setTextSelection(posWhere(editor, (node) => node.type.name === "paragraph" && Boolean(node.attrs.borderBottom)) + 1);
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual(["p:a", "bulletList[a1,a2]", "line", "line", "p:"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("in a continuation paragraph of a top-level item, adds the line inside that item", () => {
    const editor = editorWith(bullets(item("aaaaaaaa", "a", para("cccccccc", "more")), item("bbbbbbbb", "b")));
    caretIn(editor, "more");
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual(["p:a", "p:more", "line", "p:"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });

  it("with a whole nested item selected, puts the line right after that item", () => {
    const editor = editorWith(
      bullets(item("aaaaaaaa", "a", bullets(item("dddddddd", "a1"), item("eeeeeeee", "a2"))), item("bbbbbbbb", "b")),
    );
    editor.commands.setNodeSelection(posWhere(editor, (node) => node.type.name === "listItem" && node.firstChild?.textContent === "a1"));
    editor.commands.insertHorizontalLine();
    expect(shape(editor.state.doc)).toEqual(["bulletList[a,b]"]);
    expect(itemShape(editor.state.doc.child(0).child(0))).toEqual(["p:a", "bulletList[a1]", "line", "p:", "bulletList[a2]"]);
    expect(caretParagraphText(editor)).toBe("");
    expect(caretParagraphIsLine(editor)).toBe(false);
  });
});
