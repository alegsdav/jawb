import { flattenDoc } from "./doc/model";
import type { DocInline, DocJSON, DocMark, DocParagraph } from "./doc/types";

function linkOf(n: DocInline): string | undefined {
  if (n.type !== "text") return undefined;
  return n.marks?.find((m): m is Extract<DocMark, { type: "link" }> => m.type === "link")?.attrs.href;
}

const bare = (s: string): string => s.replace(/^(https?:\/\/|mailto:)/i, "").replace(/\/$/, "").toLowerCase();

/**
 * A link's text, with its address after it in brackets when the text is not the address itself, so the AI still
 * gets "LinkedIn (https://www.linkedin.com/in/x)" and the address survives the rebuild.
 */
function linkedText(text: string, href: string): string {
  return bare(text) === bare(href) ? text : `${text} (${href})`;
}

function paragraphPlainText(p: DocParagraph): string {
  const runs: { text: string; href?: string }[] = [];
  for (const n of p.content ?? []) {
    const text = n.type === "text" ? n.text : n.type === "tab" ? "\t" : "\n";
    const href = linkOf(n);
    const last = runs[runs.length - 1];
    if (last && last.href === href) last.text += text;
    else runs.push({ text, href });
  }
  return runs.map((r) => (r.href ? linkedText(r.text, r.href) : r.text)).join("");
}

export function resumePlainText(doc: DocJSON | undefined): string {
  if (!doc) return "";
  return flattenDoc(doc)
    .map((p) => {
      const body = paragraphPlainText(p.node).replace(/\t/g, " — ");
      if (!p.listType) return body;
      const indent = "  ".repeat(Math.max(0, p.depth - 1));
      return indent + (p.bullet ? "• " : "  ") + body;
    })
    .join("\n")
    .trim();
}
