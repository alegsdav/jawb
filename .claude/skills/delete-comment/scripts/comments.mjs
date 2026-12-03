#!/usr/bin/env node
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(`${process.cwd()}/package.json`);
const ts = require("typescript");
const { isAllowedComment } = await import(pathToFileURL(`${process.cwd()}/eslint-rules/no-comments.mjs`).href);

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const commentValue = (raw) => (raw.startsWith("//") ? raw.slice(2) : raw.slice(2, -2));
let kept = new Set();

function usage() {
  console.error(`Usage:
  comments.mjs list   <path...>            one JSON line per comment (file, start, end, text)
  comments.mjs count  <path...>            comments and the lines stripping would remove, per directory
  comments.mjs strip  [--keep <jsonl>] <path...>
                                           delete every comment in place (comments lint allows are kept);
                                           --keep reads a report and skips each comment listed by file and
                                           start line whose category is "Decision Record" (or has none);
                                           it aborts before writing if any entry matches no comment
  comments.mjs verify [--base <ref>] <path...>
                                           check that files differ from <ref> (default HEAD) only by comments`);
  process.exit(2);
}

function trackedFiles(paths) {
  const out = execFileSync("git", ["ls-files", "--", ...paths], { encoding: "utf8" });
  return out.split("\n").filter((f) => CODE_EXT.test(f));
}

function parse(file, text) {
  const kind = /\.(tsx|jsx)$/.test(file) ? ts.ScriptKind.TSX : /\.(mjs|cjs|js)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

function comments(sf) {
  const text = sf.getFullText();
  const found = new Map();
  const add = (ranges) => {
    for (const r of ranges ?? []) found.set(r.pos, { pos: r.pos, end: r.end, jsx: false });
  };
  const visit = (node, jsxTail = -1) => {
    if (ts.isJsxText(node)) return;
    if (ts.isJsxExpression(node) && !node.expression) {
      const inner = [...(ts.getTrailingCommentRanges(text, node.getStart() + 1) ?? []), ...(ts.getLeadingCommentRanges(text, node.getStart() + 1) ?? [])];
      if (inner.length) found.set(node.getStart(), { pos: node.getStart(), end: node.end, jsx: true, inner, node });
      return;
    }
    const parentIsJsx = node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent));
    if (parentIsJsx) jsxTail = node.end;
    else add(ts.getLeadingCommentRanges(text, node.pos));
    if (node.end !== jsxTail) add(ts.getTrailingCommentRanges(text, node.end));
    node.getChildren(sf).forEach((child) => visit(child, jsxTail));
  };
  visit(sf);
  add(ts.getLeadingCommentRanges(text, sf.endOfFileToken.pos));
  const list = [...found.values()].filter((c) => c.end <= text.length).sort((a, b) => a.pos - b.pos);
  const merged = [];
  for (const c of list) {
    const last = merged[merged.length - 1];
    if (last && c.pos < last.end) continue;
    merged.push(c);
  }
  const allowed = (r) => isAllowedComment(commentValue(text.slice(r.pos, r.end)));
  return merged.filter((c) => !kept.has(text.slice(c.pos, c.end))).flatMap((c) => {
    if (!c.jsx) return allowed(c) ? [] : [c];
    const removable = c.inner.filter((r) => !allowed(r));
    if (removable.length === c.inner.length) return [c];
    return removable.map((r) => ({ pos: r.pos, end: r.end, jsx: false }));
  });
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineOf(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function joinSplitComments(file, text) {
  const starts = lineStarts(text);
  const lineEnd = (l) => (l + 1 < starts.length ? starts[l + 1] - 1 : text.length);
  let out = "";
  let at = 0;
  for (const c of comments(parse(file, text))) {
    const sl = lineOf(starts, c.pos);
    const el = lineOf(starts, c.end - 1);
    if (sl === el) continue;
    if (!text.slice(starts[sl], c.pos).trim() || !text.slice(c.end, lineEnd(el)).trim()) continue;
    out += c.jsx ? text.slice(at, c.pos) : `${text.slice(at, c.pos).replace(/[ \t]+$/, "")}\n`;
    at = c.end;
  }
  return out + text.slice(at);
}

function sibling(node, offset) {
  const siblings = node.parent.children;
  const other = siblings[siblings.indexOf(node) + offset];
  return other && ts.isJsxText(other) && renderedJsxText(other.text) ? other : null;
}

function betweenTextLines(node) {
  return Boolean(sibling(node, -1) && sibling(node, 1));
}

function joinOneJsxComment(file, text) {
  const starts = lineStarts(text);
  const lineEnd = (l) => (l + 1 < starts.length ? starts[l + 1] - 1 : text.length);
  const back = (pos) => {
    while (pos > 0 && /\s/.test(text[pos - 1])) pos--;
    return pos;
  };
  const forward = (pos) => {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
    return pos;
  };
  for (const c of comments(parse(file, text))) {
    if (!c.jsx) continue;
    const before = text.slice(starts[lineOf(starts, c.pos)], c.pos);
    const after = text.slice(c.end, lineEnd(lineOf(starts, c.end - 1)));
    let from;
    let to;
    if (before.trim() && !after.trim() && (/[ \t]$/.test(before) || sibling(c.node, 1))) [from, to] = [c.pos, forward(c.end)];
    else if (!before.trim() && after.trim() && (/^[ \t]/.test(after) || sibling(c.node, -1))) [from, to] = [back(c.pos), c.end];
    else if (!before.trim() && !after.trim() && betweenTextLines(c.node)) [from, to] = [back(c.pos), forward(c.end)];
    else continue;
    return text.slice(0, from) + text.slice(to);
  }
  return null;
}

function joinJsxComments(file, text) {
  for (let next = joinOneJsxComment(file, text); next !== null; next = joinOneJsxComment(file, text)) text = next;
  return text;
}

function strip(file, original) {
  const text = joinJsxComments(file, joinSplitComments(file, original));
  const list = comments(parse(file, text));
  const starts = lineStarts(text);
  const lines = text.split("\n");
  const inComment = new Uint8Array(text.length);
  for (const c of list) inComment.fill(c.jsx ? 2 : 1, c.pos, c.end);
  const out = [];
  let dropped = false;
  lines.forEach((line, i) => {
    const s = starts[i];
    let kept = "";
    let touched = false;
    let endsInComment = false;
    for (let k = 0; k < line.length; k++) {
      if (inComment[s + k]) {
        touched = true;
        endsInComment = true;
        continue;
      }
      if (/\S/.test(line[k])) endsInComment = false;
      if (k > 0 && inComment[s + k - 1] === 1 && /[^\s([{]$/.test(kept) && /[^\s)\]},;]/.test(line[k])) kept += " ";
      kept += line[k];
    }
    if (!touched) {
      if (line.trim() === "" && dropped && out.length && out[out.length - 1].trim() === "") return;
      out.push(line);
      dropped = false;
      return;
    }
    if (kept.trim() === "") {
      dropped = true;
      return;
    }
    out.push(endsInComment ? kept.trimEnd() + (line.endsWith("\r") ? "\r" : "") : kept);
    dropped = false;
  });
  while (out.length && out[0].trim() === "") out.shift();
  return out.join("\n");
}

function renderedJsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  return lines
    .map((line, i) => {
      let t = line.replace(/\t/g, " ");
      if (i > 0) t = t.replace(/^ +/, "");
      if (i < lines.length - 1) t = t.replace(/ +$/, "");
      return t;
    })
    .filter(Boolean)
    .join(" ");
}

function tokens(sf) {
  const seq = [];
  let textAt = -1;
  const pushText = (t) => {
    if (!t) return;
    if (textAt !== seq.length - 1) {
      seq.push("JsxText:");
      textAt = seq.length - 1;
    }
    seq[textAt] += t;
  };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (ts.isJsxExpression(node) && !node.expression) return;
    if (ts.isJsxText(node)) return pushText(renderedJsxText(node.text));
    const kids = node.getChildren(sf);
    if (kids.length === 0 && node.kind !== ts.SyntaxKind.SyntaxList) {
      if (node.kind !== ts.SyntaxKind.EndOfFileToken) seq.push(`${node.kind}:${node.getText(sf)}`);
      return;
    }
    seq.push(`(${node.kind}`);
    kids.forEach(visit);
    seq.push(")");
  };
  visit(sf);
  return seq;
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd) usage();

if (cmd === "list" || cmd === "count") {
  if (!rest.length) usage();
  let total = 0;
  let lines = 0;
  const perFile = [];
  for (const file of trackedFiles(rest)) {
    const text = readFileSync(file, "utf8");
    const list = comments(parse(file, text));
    if (!list.length) continue;
    const starts = lineStarts(text);
    if (cmd === "list") {
      for (const c of list) {
        console.log(JSON.stringify({ file, start: lineOf(starts, c.pos) + 1, end: lineOf(starts, c.end - 1) + 1, text: text.slice(c.pos, c.end) }));
      }
      continue;
    }
    const removed = text.split("\n").length - strip(file, text).split("\n").length;
    total += list.length;
    lines += removed;
    perFile.push([removed, list.length, file]);
  }
  if (cmd === "count") {
    const dirs = new Map();
    for (const [removed, n, file] of perFile) {
      const d = dirs.get(dirname(file)) ?? [0, 0, 0];
      dirs.set(dirname(file), [d[0] + n, d[1] + removed, d[2] + 1]);
    }
    console.log(`comments: ${total}\nfiles: ${perFile.length}\nlines removed by strip: ${lines}\n`);
    console.log("comments\tlines\tfiles\tdirectory");
    for (const [dir, [n, removed, files]] of [...dirs].sort((a, b) => b[1][0] - a[1][0])) {
      console.log(`${n}\t${removed}\t${files}\t${dir}`);
    }
  }
} else if (cmd === "strip") {
  const keepLines = new Map();
  if (rest[0] === "--keep") {
    if (!rest[1]) usage();
    for (const line of readFileSync(rest[1], "utf8").split("\n")) {
      if (!line.trim()) continue;
      const { file, start, category } = JSON.parse(line);
      if (category !== undefined && category !== "Decision Record") continue;
      if (!keepLines.has(file)) keepLines.set(file, new Set());
      keepLines.get(file).add(start);
    }
    rest.splice(0, 2);
  }
  if (!rest.length) usage();
  const files = trackedFiles(rest);
  const unmatched = [];
  for (const file of files) {
    const wanted = keepLines.get(file);
    if (!wanted) continue;
    const text = readFileSync(file, "utf8");
    const starts = lineStarts(text);
    kept = new Set();
    const found = new Set(comments(parse(file, text)).map((c) => lineOf(starts, c.pos) + 1));
    for (const line of wanted) if (!found.has(line)) unmatched.push(`${file}:${line}`);
  }
  if (unmatched.length) {
    console.error(`No comment starts at ${unmatched.length} kept line(s); the files changed since the report. Re-run list and categorize them again:\n${unmatched.join("\n")}`);
    process.exit(1);
  }
  let changed = 0;
  let keptCount = 0;
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const starts = lineStarts(text);
    const keepHere = keepLines.get(file);
    kept = new Set();
    const list = comments(parse(file, text));
    if (keepHere) {
      for (const c of list) if (keepHere.has(lineOf(starts, c.pos) + 1)) kept.add(text.slice(c.pos, c.end));
      keptCount += kept.size;
    }
    if (list.length === kept.size) continue;
    writeFileSync(file, strip(file, text));
    changed++;
  }
  kept = new Set();
  console.log(`stripped comments from ${changed} files${keepLines.size ? `, kept ${keptCount} listed comments` : ""}`);
} else if (cmd === "verify") {
  let base = "HEAD";
  if (rest[0] === "--base") {
    if (!rest[1]) usage();
    base = rest[1];
    rest.splice(0, 2);
  }
  if (!rest.length) usage();
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter((f) => CODE_EXT.test(f));
  const changed = git("diff", "--name-only", "--diff-filter=d", base, "--", ...rest);
  const gone = git("diff", "--name-only", "--diff-filter=D", base, "--", ...rest);
  const untracked = git("ls-files", "--others", "--exclude-standard", "--", ...rest);
  if (!changed.length && !gone.length && !untracked.length) {
    console.error(`Nothing in scope differs from ${base}. After committing the strip, pass --base with the commit before it (e.g. --base origin/main).`);
    process.exit(1);
  }
  const bad = [...gone.map((f) => `${f}: deleted`), ...untracked.map((f) => `${f}: untracked`)];
  for (const file of changed) {
    let old;
    try {
      old = execFileSync("git", ["show", `${base}:${file}`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      bad.push(`${file}: not in ${base}`);
      continue;
    }
    const now = readFileSync(file, "utf8");
    const a = tokens(parse(file, old));
    const b = tokens(parse(file, now));
    const found = a.findIndex((t, k) => t !== b[k]);
    const i = found === -1 ? Math.min(a.length, b.length) : found;
    if (a.length !== b.length || found !== -1) bad.push(`${file}: code differs near token ${i}: ${JSON.stringify(a[i])} vs ${JSON.stringify(b[i])}`);
  }
  if (bad.length) {
    console.error(`Changes beyond comments in ${bad.length} file(s):\n${bad.join("\n")}`);
    process.exit(1);
  }
  console.log(`verified ${changed.length} changed file(s): only comments differ from ${base}`);
} else {
  usage();
}
