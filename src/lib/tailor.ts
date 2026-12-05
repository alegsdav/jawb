import type { Item, Resume, Section } from "./types";
import { resumeDoc, withDoc } from "./resume";
import { sameParagraph } from "./master";
import { flattenDoc, insertParagraphsAfter, removeParagraphs, setParagraphText, type FlatEntry } from "./doc/model";
import type { DocInline, DocJSON, DocList, DocParagraph, FlatParagraph } from "./doc/types";

/**
 * Helpers for a job's tailored copy of the master resume (the copy is a document, like the master).
 *
 * A tailored copy carries `baseline`: the master's text when the copy was made (or last pulled), per paragraph id.
 * The copy keeps the master's paragraph ids, which is what links the two. Comparing the copy, its baseline and the
 * current master tells apart "the user edited (or deleted) this here" from "the master changed (or added, removed)
 * it since".
 */

function textsOf(doc: DocJSON): Map<string, string> {
  return new Map(flattenDoc(doc).map((p) => [p.id, p.text]));
}

export function makeBaseline(master: Resume): Record<string, string> {
  return Object.fromEntries(textsOf(resumeDoc(master)));
}

function makeFormats(master: Resume): Record<string, string> {
  return Object.fromEntries(flattenDoc(resumeDoc(master)).map((p) => [p.id, JSON.stringify(p.node)]));
}

export function stripBaseline(r: Resume): Resume {
  const { baseline: _b, baselineFormats: _f, ...rest } = r;
  void _b;
  void _f;
  return rest;
}

/** A job's tailored copy: the master without its facts (facts never go to employers), plus its baseline. */
export function cloneForJob(master: Resume): Resume {
  const { facts: _facts, baseline: _b, baselineFormats: _f, ...body } = master;
  void _facts;
  void _b;
  void _f;
  return { ...structuredClone(body), baseline: makeBaseline(master), baselineFormats: makeFormats(master) };
}

function stringMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/**
 * `baseline` from stored row content (normalizeResume doesn't keep it). Non-text values and the legacy
 * "header.name" / "header.contact" keys are dropped.
 */
export function readBaseline(raw: unknown): Record<string, string> | undefined {
  const b = stringMap((raw as { baseline?: unknown } | null)?.baseline);
  return b && Object.fromEntries(Object.entries(b).filter(([k]) => !k.startsWith("header.")));
}

export function readBaselineFormats(raw: unknown): Record<string, string> | undefined {
  return stringMap((raw as { baselineFormats?: unknown } | null)?.baselineFormats);
}

export function ensureBaseline(copy: Resume, master: Resume): { resume: Resume; added: boolean } {
  if (copy.baseline) return { resume: copy, added: false };
  return { resume: { ...copy, baseline: makeBaseline(master), baselineFormats: makeFormats(master) }, added: true };
}

function recordedAttrs(raw: string | undefined): DocParagraph["attrs"] | undefined {
  if (raw === undefined) return undefined;
  try {
    return (JSON.parse(raw) as DocParagraph).attrs;
  } catch {
    return undefined;
  }
}

function nextFormats(copy: Resume, master: Resume, next: Record<string, string>, after: Resume): Record<string, string> {
  const oldBase = copy.baseline ?? {};
  const oldFormats = copy.baselineFormats ?? {};
  const mById = new Map(flattenDoc(resumeDoc(master)).map((p) => [p.id, p] as const));
  const aById = new Map(flattenDoc(resumeDoc(after)).map((p) => [p.id, p] as const));
  const out: Record<string, string> = {};
  for (const [id, text] of Object.entries(next)) {
    const m = mById.get(id);
    const a = aById.get(id);
    if (m && m.text === text && a && sameParagraph(a, m)) out[id] = JSON.stringify(m.node);
    else if (oldBase[id] === text && oldFormats[id] !== undefined) out[id] = oldFormats[id];
    else if (m && m.text === text) {
      const attrs = recordedAttrs(oldFormats[id]) ?? a?.node.attrs;
      out[id] = JSON.stringify(attrs ? { ...m.node, attrs } : m.node);
    }
  }
  return out;
}

export function withBaseline(copy: Resume, master: Resume, next: Record<string, string>, doc?: DocJSON): Resume {
  const applied = doc ? withDoc(copy, doc) : copy;
  const out: Resume = { ...applied, baseline: next };
  if (!copy.baselineFormats) return out;
  return { ...out, baselineFormats: nextFormats(copy, master, next, out) };
}

export function compareMap(baseline: Record<string, string> | undefined, master: Resume | null): Map<string, string> | null {
  if (baseline) return new Map(Object.entries(baseline));
  return master ? textsOf(resumeDoc(master)) : null;
}

export type PullGroup = { kind: "section" | "item" | "bullet"; id: string; label: string; where: string; ids: string[] };
export type PullAddition = PullGroup;
/** Something this copy still has that the master removed since the baseline. Never removed automatically. */
export type PullRemoval = PullGroup;

export type PullPlan = {
  bullets: number;
  skipped: number;
  total: number;
  additions: PullAddition[];
  removals: PullRemoval[];
};

const NONE: PullPlan = { bullets: 0, skipped: 0, total: 0, additions: [], removals: [] };

export const hasPullChanges = (p: PullPlan) => p.total > 0 || p.additions.length > 0 || p.removals.length > 0;

const short = (t: string, n = 90) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const itemLabel = (it: Item) => [it.title, it.subtitle].map((x) => x.trim()).filter(Boolean).join(" — ") || "Untitled entry";
const sectionLabel = (s: Section) => s.title.trim() || "Untitled section";

function describeRun(r: Resume, run: FlatParagraph[]): PullGroup {
  const first = run[0];
  const ids = run.map((p) => p.id);
  for (const s of r.sections) {
    if (s.id === first.id) return { kind: "section", id: first.id, label: sectionLabel(s), where: "", ids };
    for (const it of s.items) {
      if (it.id === first.id) return { kind: "item", id: first.id, label: itemLabel(it), where: sectionLabel(s), ids };
      if (it.bullets.some((b) => b.id === first.id)) {
        return { kind: "bullet", id: first.id, label: short(first.text.trim()), where: itemLabel(it), ids };
      }
    }
  }
  return { kind: "bullet", id: first.id, label: short(first.text.trim()), where: "", ids };
}

function runsOf(paras: FlatParagraph[], pick: (p: FlatParagraph) => boolean): FlatParagraph[][] {
  const out: FlatParagraph[][] = [];
  let open = false;
  for (const p of paras) {
    if (!pick(p)) {
      open = false;
      continue;
    }
    if (!open) {
      if (!p.text.trim()) continue;
      out.push([]);
      open = true;
    }
    out[out.length - 1].push(p);
  }
  return out;
}

function additionGroups(copy: Resume, master: Resume): PullGroup[] {
  const have = new Set(flattenDoc(resumeDoc(copy)).map((p) => p.id));
  const base = copy.baseline ?? {};
  const mflat = flattenDoc(resumeDoc(master));
  return runsOf(mflat, (p) => !have.has(p.id) && !(p.id in base)).map((run) => describeRun(master, run));
}

function removalGroups(copy: Resume, master: Resume): PullGroup[] {
  const base = copy.baseline ?? {};
  const inMaster = new Set(flattenDoc(resumeDoc(master)).map((p) => p.id));
  const cflat = flattenDoc(resumeDoc(copy));
  return runsOf(cflat, (p) => p.id in base && base[p.id] === p.text && !inMaster.has(p.id)).map((run) => describeRun(copy, run));
}

function textChanges(copy: Resume, master: Resume): { take: FlatParagraph[]; skipped: number } {
  const base = copy.baseline ?? {};
  const mById = new Map(flattenDoc(resumeDoc(master)).map((p) => [p.id, p] as const));
  const take: FlatParagraph[] = [];
  let skipped = 0;
  for (const p of flattenDoc(resumeDoc(copy))) {
    const old: string | undefined = base[p.id];
    const m = mById.get(p.id);
    if (old === undefined || !m || m.text === old || p.text === m.text) continue;
    if (p.text === old) take.push(m);
    else skipped++;
  }
  return { take, skipped };
}

export function planPull(copy: Resume | null, master: Resume | null): PullPlan {
  if (!copy || !master || !copy.baseline) return NONE;
  const { take, skipped } = textChanges(copy, master);
  return {
    bullets: take.length,
    skipped,
    total: take.length,
    additions: additionGroups(copy, master),
    removals: removalGroups(copy, master),
  };
}

function takeTexts(base: Record<string, string> | undefined, master: Resume, ids: Iterable<string>): Record<string, string> {
  const all = makeBaseline(master);
  const out: Record<string, string> = { ...base };
  for (const id of ids) if (id in all) out[id] = all[id];
  return out;
}

/**
 * The baseline after a pull: the current master, except that additions not taken yet stay out (so they're still
 * offered) and removed paragraphs keep their old text (so they're still listed).
 */
function rebase(copy: Resume, master: Resume, plan: PullPlan): Record<string, string> {
  const old = copy.baseline ?? {};
  const next = makeBaseline(master);
  for (const a of plan.additions) for (const id of a.ids) delete next[id];
  for (const r of plan.removals) for (const id of r.ids) if (id in old) next[id] = old[id];
  return next;
}

function mapParagraphs(doc: DocJSON, fn: (p: DocParagraph) => DocParagraph): DocJSON {
  const mapList = (list: DocList): DocList =>
    ({
      ...list,
      content: list.content.map((li) => ({
        ...li,
        content: (li.content ?? []).map((c) => (c.type === "paragraph" ? fn(c) : mapList(c))),
      })),
    }) as DocList;
  return {
    ...doc,
    content: (doc.content ?? []).map((b) => (b.type === "paragraph" ? fn(b) : mapList(b))),
  };
}

function withInline(p: DocParagraph, content: DocInline[] | undefined): DocParagraph {
  const out: DocParagraph = { ...p };
  delete out.content;
  if (content?.length) out.content = content;
  return out;
}

export function applyPull(copy: Resume, master: Resume): { resume: Resume } & PullPlan {
  const plan = planPull(copy, master);
  const sources = new Map(textChanges(copy, master).take.map((m) => [m.id, m.node] as const));
  const doc = mapParagraphs(resumeDoc(copy), (p) => {
    const src = sources.get(p.attrs?.id ?? "");
    return src ? withInline(p, src.content) : p;
  });
  return { resume: withBaseline(copy, master, rebase(copy, master, plan), doc), ...plan };
}

const entryOf = (p: FlatParagraph): FlatEntry => ({
  node: p.node,
  listType: p.listType,
  listAttrs: p.listAttrs,
  depth: p.depth,
  bullet: p.bullet,
});

export function addFromMaster(copy: Resume, master: Resume, add: Pick<PullAddition, "id">): Resume {
  const group = additionGroups(copy, master).find((g) => g.id === add.id);
  if (!group) return copy;
  const mflat = flattenDoc(resumeDoc(master));
  const wanted = new Set(group.ids);
  const entries = mflat.filter((p) => wanted.has(p.id)).map(entryOf);
  const have = new Set(flattenDoc(resumeDoc(copy)).map((p) => p.id));
  const before = mflat.slice(0, mflat.findIndex((p) => p.id === group.id)).reverse().find((p) => have.has(p.id));
  const doc = insertParagraphsAfter(resumeDoc(copy), before?.id ?? null, entries);
  return withBaseline(copy, master, takeTexts(copy.baseline, master, group.ids), doc);
}

export function addAllFromMaster(copy: Resume, master: Resume): Resume {
  return planPull(copy, master).additions.reduce((r, a) => addFromMaster(r, master, a), copy);
}

export function dismissAdditions(copy: Resume, master: Resume, adds: Pick<PullAddition, "id">[]): Resume {
  const groups = additionGroups(copy, master);
  const ids = adds.flatMap((a) => groups.find((g) => g.id === a.id)?.ids ?? []);
  return withBaseline(copy, master, takeTexts(copy.baseline, master, ids));
}

export function resolveRemoval(copy: Resume, master: Resume, removal: Pick<PullRemoval, "ids">, choice: "remove" | "keep"): Resume {
  const baseline = { ...copy.baseline };
  for (const id of removal.ids) delete baseline[id];
  const doc = choice === "remove" ? removeParagraphs(resumeDoc(copy), removal.ids) : resumeDoc(copy);
  return withBaseline(copy, master, baseline, doc);
}

export function replaceBullet(r: Resume, bulletId: string, text: string): Resume {
  return withDoc(r, setParagraphText(resumeDoc(r), bulletId, text));
}

export const JOB_FIELDS = [
  "company", "title", "location", "url", "description", "status", "date_applied", "follow_up_date", "notes",
  "cover_letter", "deadline", "submitted_resume", "submitted_at", "submitted_tailored", "reached_interview",
  "suggestions_total", "suggestions_pending",
] as const;

const eq = (a: unknown, b: unknown) =>
  a === b || ((a ?? null) === null && (b ?? null) === null) ||
  (typeof a === "object" && typeof b === "object" && a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));

export function diffFields<T extends object, K extends keyof T>(prev: T, next: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (!eq(prev[k], next[k])) out[k] = next[k];
  return out;
}

export function omitKeys<T extends object>(o: T, keys: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>;
}

export function missingOptionalColumns(message: string | undefined, optional: readonly string[]): string[] {
  const named = optional.filter((c) => new RegExp(`['"\\s.]${c}['"\\s]|column ${c}\\b`, "i").test(` ${message ?? ""} `));
  return named.length ? named : [...optional];
}
