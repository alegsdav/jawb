/**
 * A tiny, safe subset of formatting for the tutor's replies (B7): **bold**, line breaks, and "- " list lines. It
 * returns plain data; the component turns it into React elements (never HTML), so model text cannot inject markup.
 * Tested in tests/tutor-rich-text.test.ts.
 */

export type RichSpan = { text: string; bold: boolean };
export type RichBlock = { kind: "p"; lines: RichSpan[][] } | { kind: "ul"; items: RichSpan[][] };

const LIST_LINE = /^\s*-\s+(.*)$/;
const BOLD = /\*\*(.+?)\*\*/g;

/** Splits one line into spans: text between a closed pair of ** is bold. Any other ** is kept as plain text. */
export function inlineSpans(line: string): RichSpan[] {
  const out: RichSpan[] = [];
  let last = 0;
  for (const m of line.matchAll(BOLD)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: line.slice(last, at), bold: false });
    out.push({ text: m[1], bold: true });
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false });
  return out;
}

/** The reply's blocks: paragraphs (a blank line ends one) and runs of "- " lines as one list. */
export function parseTutorText(text: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  let para: RichSpan[][] = [];
  let list: RichSpan[][] = [];
  const endPara = () => {
    if (para.length) blocks.push({ kind: "p", lines: para });
    para = [];
  };
  const endList = () => {
    if (list.length) blocks.push({ kind: "ul", items: list });
    list = [];
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const item = LIST_LINE.exec(raw);
    if (item) {
      endPara();
      list.push(inlineSpans(item[1].trim()));
    } else if (raw.trim() === "") {
      endPara();
      endList();
    } else {
      endList();
      para.push(inlineSpans(raw.trim()));
    }
  }
  endPara();
  endList();
  return blocks;
}
