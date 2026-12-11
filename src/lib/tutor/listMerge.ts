import type { MemoryPatch } from "./api-contract";
import type { Memory, TutorProfile } from "./types";

export type ProfileOp = Extract<MemoryPatch, { op: "profile" }>;
export type ListName = "goals" | "avoid" | "skills" | "strengths" | "gaps";
type Bases = NonNullable<ProfileOp["base"]>;

const LISTS: readonly ListName[] = ["goals", "avoid", "skills", "strengths", "gaps"];

const keyOf = (item: string) => item.trim().toLowerCase();

export function mergeListEdit(base: string[], next: string[], server: string[]): string[] {
  const baseItems = new Set(base.map((item) => item.trim()));
  const nextItems = new Set(next.map((item) => item.trim()));
  const removed = new Set(base.filter((item) => !nextItems.has(item.trim())).map(keyOf));
  const out = server.filter((item) => !removed.has(keyOf(item)));
  const present = new Set(out.map(keyOf));
  for (const item of next) {
    const key = keyOf(item);
    if (baseItems.has(item.trim()) || present.has(key)) continue;
    present.add(key);
    out.push(item);
  }
  return out;
}

function sentList(op: ProfileOp, list: ListName): string[] | undefined {
  return list === "strengths" || list === "gaps" ? op.priorities?.[list] : op[list];
}

function serverList(profile: TutorProfile, list: ListName): string[] {
  return list === "strengths" || list === "gaps" ? profile.priorities[list] : profile[list];
}

function setList(op: ProfileOp, list: ListName, items: string[]): void {
  if (list === "strengths" || list === "gaps") op.priorities = { ...op.priorities, [list]: items };
  else op[list] = items;
}

export function withListBase(op: MemoryPatch, profile: TutorProfile, changeBase?: Partial<Record<ListName, string[]>>): MemoryPatch {
  if (op.op !== "profile") return op;
  const base: Bases = {};
  for (const list of LISTS) if (sentList(op, list) !== undefined) base[list] = changeBase?.[list] ?? serverList(profile, list);
  return Object.keys(base).length ? { ...op, base } : op;
}

export function rebaseListOp(op: ProfileOp, fresh: Memory): ProfileOp {
  const seen: Partial<Bases> = op.base ?? {};
  const base: Bases = {};
  const out: ProfileOp = { ...op, base };
  for (const list of LISTS) {
    const sent = sentList(op, list);
    if (sent === undefined) continue;
    const server = serverList(fresh.profile, list);
    setList(out, list, mergeListEdit(seen[list] ?? [], sent, server));
    base[list] = server;
  }
  return out;
}

export function withListsApplied(memory: Memory, op: ProfileOp): Memory {
  const profile: TutorProfile = { ...memory.profile };
  for (const list of LISTS) {
    const sent = sentList(op, list);
    if (sent === undefined) continue;
    if (list === "strengths" || list === "gaps") profile.priorities = { ...profile.priorities, [list]: sent };
    else profile[list] = sent;
  }
  return { ...memory, profile };
}
