import { useEffect, useMemo, useState } from "react";
import { outlineFromDoc } from "../doc/outline";
import { resumeDoc } from "../resume";
import type { Resume } from "../types";
import { tutorConfig, type TutorConfig } from "./config";
import { numbersIn } from "./numbers";

export type BulletSnapshot = { bullet_id: string; text: string };
export type EntrySnapshot = { entry_id: string; bullets: BulletSnapshot[] };
export type MaterialChange = { entry_id: string; bullets: BulletSnapshot[] };

export const APPLY_SUPPRESS_MS = 30_000;

const tokens = (s: string): string[] =>
  s
    .split(/\s+/)
    .map((w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

export function wordsChanged(before: string, after: string): number {
  const a = tokens(before);
  const b = tokens(after);
  if (a.length === 0 || b.length === 0) return a.length + b.length;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    }
    prev = row;
  }
  const lcs = prev[b.length];
  return a.length - lcs + (b.length - lcs);
}

export function numbersChanged(before: string, after: string): boolean {
  const a = numbersIn(before).sort();
  const b = numbersIn(after).sort();
  return a.length !== b.length || a.some((n, i) => n !== b[i]);
}

export function isMaterial(before: string, after: string, cfg: Pick<TutorConfig, "materialMinChangedWords"> = tutorConfig()): boolean {
  if (before === after) return false;
  return numbersChanged(before, after) || wordsChanged(before, after) >= cfg.materialMinChangedWords;
}

export function snapshotEntries(resume: Resume): EntrySnapshot[] {
  const out: EntrySnapshot[] = [];
  for (const s of outlineFromDoc(resumeDoc(resume)).sections) {
    for (const it of s.items) {
      out.push({ entry_id: it.id, bullets: it.bullets.map((b) => ({ bullet_id: b.id, text: b.text })) });
    }
  }
  return out;
}

const textsOf = (e: EntrySnapshot) => new Map(e.bullets.map((b) => [b.bullet_id, b.text] as const));

function sameTexts(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, text] of b) if (a.get(id) !== text) return false;
  return true;
}

export class EditWatch {
  private seen = new Map<string, Map<string, string>>();
  private checked = new Map<string, Map<string, string>>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private suppressed = new Map<string, number>();
  private started = false;

  constructor(
    private readonly cfg: TutorConfig,
    private readonly emit: (change: MaterialChange) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  update(entries: EntrySnapshot[] | null): void {
    if (!entries) return;
    const present = new Set(entries.map((e) => e.entry_id));
    for (const id of [...this.seen.keys()]) {
      if (!present.has(id)) this.drop(id);
    }
    for (const e of entries) {
      const current = textsOf(e);
      if (!this.started) {
        this.seen.set(e.entry_id, current);
        this.checked.set(e.entry_id, new Map(current));
        continue;
      }
      const before = this.seen.get(e.entry_id);
      if (before && sameTexts(before, current)) continue;
      this.seen.set(e.entry_id, current);
      if (!this.checked.has(e.entry_id)) this.checked.set(e.entry_id, new Map());
      this.restart(e.entry_id);
    }
    this.started = true;
  }

  suppress(bulletIds: string[]): void {
    const until = this.now() + APPLY_SUPPRESS_MS;
    for (const id of bulletIds) this.suppressed.set(id, until);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.seen.clear();
    this.checked.clear();
    this.suppressed.clear();
    this.started = false;
  }

  private restart(entryId: string): void {
    const old = this.timers.get(entryId);
    if (old) clearTimeout(old);
    this.timers.set(entryId, setTimeout(() => this.settle(entryId), this.cfg.editIdleMs));
  }

  private drop(entryId: string): void {
    const t = this.timers.get(entryId);
    if (t) clearTimeout(t);
    this.timers.delete(entryId);
    this.seen.delete(entryId);
    this.checked.delete(entryId);
  }

  private settle(entryId: string): void {
    this.timers.delete(entryId);
    const current = this.seen.get(entryId);
    const checked = this.checked.get(entryId);
    if (!current || !checked) return;
    const now = this.now();
    const changed: BulletSnapshot[] = [];
    let material = false;
    for (const [bullet_id, text] of current) {
      const before = checked.get(bullet_id) ?? "";
      if (before === text) continue;
      if ((this.suppressed.get(bullet_id) ?? 0) > now) {
        checked.set(bullet_id, text);
        continue;
      }
      changed.push({ bullet_id, text });
      if (isMaterial(before, text, this.cfg)) material = true;
    }
    // Small edits are not reported, and keep accumulating against the last checked text until they add up.
    if (!material) return;
    for (const c of changed) checked.set(c.bullet_id, c.text);
    if (changed.length) this.emit({ entry_id: entryId, bullets: changed });
  }
}

export function useEditWatcher(
  resume: Resume | null,
  onMaterialChange: (change: MaterialChange) => void,
): { suppress: (bulletIds: string[]) => void } {
  const [latest] = useState(() => ({ current: onMaterialChange }));
  const [watch] = useState(() => new EditWatch(tutorConfig(), (c) => latest.current(c)));
  useEffect(() => {
    latest.current = onMaterialChange;
  });
  useEffect(() => {
    watch.update(resume ? snapshotEntries(resume) : null);
  }, [resume, watch]);
  useEffect(() => () => watch.dispose(), [watch]);
  return useMemo(() => ({ suppress: (ids: string[]) => watch.suppress(ids) }), [watch]);
}
