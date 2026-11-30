/**
 * A tiny, safe subset of formatting for the tutor's replies (B7): **bold**, line breaks, and "- " list lines. It
 * returns plain data; the component turns it into React elements (never HTML), so model text cannot inject markup.
 * Tested in tests/tutor-rich-text.test.ts.
 */

export type RichSpan = { text: string; bold: boolean };
export type RichBlock = { kind: "p"; lines: RichSpan[][] } | { kind: "ul"; items: RichSpan[][] };

const LIST_LINE = /^\s*-\s+(.*)$/;
const BOLD = /\*\*(.+?)\*\*/g;
/** A well-formed tag token such as <question> or </question>. "a < b" and "<3" do not match. */
const TAG_TOKEN = /<\/?[a-z_][a-z0-9_-]*>/gi;

/** Removes pseudo-XML tag tokens the model sometimes writes (the reply is plain text). Used at render and at save. */
export function stripTagTokens(text: string): string {
  return text.replace(TAG_TOKEN, "");
}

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

/**
 * The words a reply's blocks show, counted the way the renderer splits them: per span, on whitespace. The reveal
 * cursor counts in these, so it and the rendered text always agree.
 */
export function revealWordTokens(span: string): string[] {
  return span.split(/\s+/).filter((w) => w.length > 0);
}

export function countRevealWords(blocks: RichBlock[]): number {
  let n = 0;
  const count = (spans: RichSpan[][]) => {
    for (const line of spans) for (const s of line) n += revealWordTokens(s.text).length;
  };
  for (const block of blocks) count(block.kind === "p" ? block.lines : block.items);
  return n;
}

/** Backlog (words) above which the reveal speeds up, so a very long reply cannot take forever. */
export const REVEAL_SAFETY_BACKLOG = 400;

/**
 * How many words the reveal adds on one tick: exactly one a tick (the same pace as FlowText's WORD_MS fade, with no
 * acceleration on a burst), except the safety valve: past REVEAL_SAFETY_BACKLOG words behind, ceil(backlog / 100).
 */
export function revealStep(backlog: number): number {
  const behind = Math.max(0, backlog);
  return behind > REVEAL_SAFETY_BACKLOG ? Math.ceil(behind / 100) : 1;
}

/** The reveal cursor after one tick: `shown` words plus a step, never past `total`. */
export function nextRevealCount(shown: number, total: number): number {
  if (shown >= total) return total;
  return Math.min(total, shown + revealStep(total - shown));
}

/** The reveal's word index from a rendered word's position: words below `shown` are visible. */
export function isRevealed(wordIndex: number, shown: number): boolean {
  return wordIndex < shown;
}

/** The reply's blocks: paragraphs (a blank line ends one) and runs of "- " lines as one list. */
export function parseTutorText(input: string): RichBlock[] {
  const text = stripTagTokens(input);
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
