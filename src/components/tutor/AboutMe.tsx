"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AboutMeProps, DocBridge } from "@/components/tutor/contracts";
import type { MemoryPatch } from "@/lib/tutor/api-contract";
import {
  buildTree,
  createRequestSequencer,
  MEMORY_CHANGED_EVENT,
  membershipDecision,
  membershipTargetOf,
  remapIds,
  restoreExperienceOps,
  restoreFactOps,
  temporaryIdsIn,
  type ListKey,
  type MembershipState,
  type TreeNode,
} from "@/lib/tutor/aboutMeTree";
import type { NudgeLevel } from "@/lib/tutor/config";
import { NUDGE_LEVELS, NUDGES_CHANGED_EVENT, nudgeLevelOf, withNudgeLevel } from "@/lib/tutor/nudges";
import type { Experience, ExperienceKind, Memory, SavedBullet, TutorProfile } from "@/lib/tutor/types";

const NUDGE_OPTIONS: readonly (readonly [NudgeLevel, string])[] = [
  ["on", "On"],
  ["low", "Low"],
  ["off", "Off"],
];
import type { Fact } from "@/lib/types";
import { GENERIC_MESSAGE, NETWORK_MESSAGE, getApi, patchApi } from "@/lib/api";
import { UndoToast } from "@/components/UndoToast";
import { LoadingState } from "@/components/ui/loading-state";
import { AboutMeTree, type Draft, type EditTarget, type TreeActions, type TreeCtx } from "@/components/tutor/AboutMeTree";

/** Length limits, matching the server's MemoryPatch schema. */
const LIMIT = { summary: 4000, listItem: 200, fact: 300, bullet: 400, title: 120 } as const;

const KIND_OPTIONS: { value: ExperienceKind; label: string }[] = [
  { value: "work", label: "Work" },
  { value: "project", label: "Project" },
  { value: "leadership", label: "Leadership & Activities" },
  { value: "education", label: "Education" },
  { value: "other", label: "Other" },
];

const LIST_NOUN: Record<ListKey, string> = { goals: "goal", skills: "skill", avoid: "topic", strengths: "strength", gaps: "gap" };
/** Today's note is stored at most this long (the server's limit for day_summary). */
const DAY_NOTE_LIMIT = 1000;
const RESUME_LOCK = "It's on your resume. Click its dot to take it off first.";

const EMPTY_PROFILE: TutorProfile = {
  summary: "",
  goals: [],
  avoid: [],
  skills: [],
  settings: {},
  priorities: { strengths: [], gaps: [], weakest_bullet_ids: [] },
  data_consent: false,
  onboarded_at: null,
};
const EMPTY_MEMORY: Memory = { profile: EMPTY_PROFILE, experiences: [], facts: [], saved_bullets: [] };

/**
 * One user action: what it does to the memory on screen (`optimistic`) and the server calls that make it true
 * (`ops`, sent one at a time). `creates` marks a row this action adds on screen under a temporary id: its
 * `find` picks the server's id for that row out of the response, so queued edits can use it.
 */
type Creates = { tmpId: string; find: (before: Memory, after: Memory) => string | undefined };
type Change = { optimistic: (m: Memory) => Memory; ops: MemoryPatch[]; creates?: Creates };
/** The profile fields a plain change sets. The priorities and today's note have their own changes (listChange, dayNoteChange). */
type ProfilePatch = Omit<Extract<MemoryPatch, { op: "profile" }>, "op" | "priorities" | "day_summary">;

const profileChange = (patch: ProfilePatch): Change => ({
  optimistic: (m) => ({ ...m, profile: { ...m.profile, ...patch } }),
  ops: [{ op: "profile", ...patch }],
});

const listPatch = (list: ListKey, items: string[]): ProfilePatch =>
  list === "goals" ? { goals: items } : list === "skills" ? { skills: items } : { avoid: items };

/** A list the tutor reads (goals, skills, topics to avoid): the profile. The priorities (strengths, gaps) are stored apart. */
const listChange = (list: ListKey, items: string[]): Change =>
  list === "strengths" || list === "gaps"
    ? {
        optimistic: (m) => ({ ...m, profile: { ...m.profile, priorities: { ...m.profile.priorities, [list]: items } } }),
        ops: [{ op: "profile", priorities: list === "strengths" ? { strengths: items } : { gaps: items } }],
      }
    : profileChange(listPatch(list, items));

/** Today's note: what the tutor reads from today's chat. "" clears it. */
const dayNoteChange = (text: string): Change => ({
  optimistic: (m) => ({ ...m, day_summary: text }),
  ops: [{ op: "profile", day_summary: text }],
});

const experienceUpsert = (e: Experience): MemoryPatch => ({
  op: "experience.upsert",
  experience: {
    id: e.id,
    kind: e.kind,
    title: e.title,
    org: e.org ?? null,
    dates: e.dates ?? null,
    location: e.location ?? null,
    entry_id: e.entry_id ?? null,
  },
});

/** A copy of the map without `key` (the map itself is never changed: it is React state). */
const withoutKey = <V,>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> => {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
};

/** Ids for rows added on screen before the server answers. The server replaces them with its own. */
const tempId = () => `tmp-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Undo of a fact delete. The deleted row is gone, so the fact is created again: it shows under a temporary id until
 * the server's row replaces it.
 */
const restoreFact = (fact: Fact): Change => {
  const tmpId = tempId();
  return {
    optimistic: (m) => ({ ...m, facts: [...m.facts, { ...fact, id: tmpId }] }),
    ops: restoreFactOps(fact),
    creates: {
      tmpId,
      find: (before, after) =>
        after.facts.find((f) => !before.facts.some((b) => b.id === f.id) && f.text === fact.text)?.id,
    },
  };
};

/**
 * Undo of an experience delete. The experience is created again under a temporary id, and its kept facts are linked
 * to it. Its saved bullets appear when the server returns them, with their new ids.
 */
const restoreExperience = (exp: Experience, linked: Fact[], bullets: SavedBullet[]): Change => {
  const tmpId = tempId();
  const linkedIds = new Set(linked.map((f) => f.id));
  return {
    optimistic: (cur) => ({
      ...cur,
      experiences: [...cur.experiences, { ...exp, id: tmpId }],
      facts: cur.facts.map((f) => (linkedIds.has(f.id) ? { ...f, experience_id: tmpId } : f)),
    }),
    ops: restoreExperienceOps(exp, tmpId, linked, bullets),
    creates: {
      tmpId,
      find: (before, after) =>
        after.experiences.find((e) => !before.experiences.some((x) => x.id === e.id) && e.title === exp.title)?.id,
    },
  };
};
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

/** DELETE /api/tutor/memory. lib/api.ts has no DELETE helper, so this one follows its error rules. */
async function deleteAllRequest(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/tutor/memory", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    if (res.ok) return { ok: true };
    const json = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, error: typeof json?.error === "string" ? json.error : GENERIC_MESSAGE };
  } catch {
    return { ok: false, error: NETWORK_MESSAGE };
  }
}

/**
 * The About Me tab: the source of truth for what the tutor knows, as a folder tree: the resume's lines and what the
 * tutor remembers. Every row is edited the same way; a line on the resume is edited in the resume, live (`bridge`).
 * The membership dot moves an experience or a bullet onto or off the resume. Deletes can be undone for a few seconds.
 * With `initial` (or `offline`) it works on local state only, which the dev preview uses; without `bridge` the
 * resume cannot be changed from here and the dots only show the state.
 */
export function AboutMe(props: AboutMeProps & { initial?: Memory; offline?: boolean; bridge?: DocBridge }) {
  const { onOpenInTutor, initial, offline = false, master = null, bridge } = props;

  const [memory, setMemory] = useState<Memory | null>(() => initial ?? (offline ? EMPTY_MEMORY : null));
  /**
   * Experiences just put on the resume, and the entry the document put each at, until the library's link comes back.
   * They show as on the resume meanwhile, because that entry is on the resume now.
   */
  const [pendingEntries, setPendingEntries] = useState<ReadonlyMap<string, string>>(() => new Map());
  const memoryRef = useRef(memory);
  const [sequencer] = useState(createRequestSequencer);
  /** Temporary ids of rows being created on the server, each resolving to the server's id (or null on failure). */
  const pendingTemp = useRef(new Map<string, { promise: Promise<string | null>; settle: (id: string | null) => void }>());
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [toast, setToast] = useState<{ id: number; message: string; undo: Change } | null>(null);
  const [adding, setAdding] = useState<{ kind: ExperienceKind; title: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  const setAll = useCallback((next: Memory) => {
    memoryRef.current = next;
    setMemory(next);
  }, []);

  const load = async () => {
    setLoadError(undefined);
    const res = await getApi<Memory>("/api/tutor/memory");
    if (res.data) setAll(res.data);
    else setLoadError(res.error ?? GENERIC_MESSAGE);
  };

  useEffect(() => {
    if (initial || offline) return;
    let cancelled = false;
    void (async () => {
      const res = await getApi<Memory>("/api/tutor/memory");
      if (cancelled) return;
      if (res.data) setAll(res.data);
      else setLoadError(res.error ?? GENERIC_MESSAGE);
    })();
    return () => {
      cancelled = true;
    };
  }, [initial, offline, setAll]);

  // A pending experience stops being pending once the library links it to the entry it was put at.
  useEffect(() => {
    if (!memory) return;
    setPendingEntries((prev) => {
      const landed = [...prev].filter(([id, entry]) => memory.experiences.some((e) => e.id === id && e.entry_id === entry));
      if (landed.length === 0) return prev;
      const next = new Map(prev);
      for (const [id] of landed) next.delete(id);
      return next;
    });
  }, [memory]);

  // The resume page saved a structural edit's library side: reload the memory, so the dots show what is on the resume now.
  // A response is applied only while it is the newest request (see commit).
  useEffect(() => {
    if (initial || offline) return;
    const onChanged = () => {
      const reqId = sequencer.next();
      void getApi<Memory>("/api/tutor/memory").then((res) => {
        if (res.data && sequencer.isLatest(reqId)) setAll(res.data);
      });
    };
    window.addEventListener(MEMORY_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MEMORY_CHANGED_EVENT, onChanged);
  }, [initial, offline, sequencer, setAll]);

  /**
   * Shows the change on screen at once, then sends its ops. Edits that refer to a row still being created wait
   * for that create and then use the server's id. A response is applied only while it is the newest request.
   * Resolves true when the server accepted all of the ops.
   */
  const commit = async (change: Change): Promise<boolean> => {
    const snapshot = memoryRef.current;
    if (!snapshot) return false;
    setActionError(undefined);
    setAll(change.optimistic(snapshot));
    if (offline) return true;

    let settle: ((id: string | null) => void) | null = null;
    if (change.creates) {
      let resolve!: (id: string | null) => void;
      const promise = new Promise<string | null>((r) => {
        resolve = r;
      });
      pendingTemp.current.set(change.creates.tmpId, { promise, settle: resolve });
      settle = resolve;
    }
    const fail = (message: string) => {
      settle?.(null);
      setActionError(message);
      return false;
    };

    // The change's own temporary id (a restored experience) is not awaited: the op that creates that row comes first
    // in `ops`, and its real id is read from that op's answer.
    const own = change.creates?.tmpId;
    const UNDONE = "That item didn't save, so this change was undone. Try again.";
    const map = new Map<string, string>();
    for (const tmp of new Set(change.ops.flatMap((op) => temporaryIdsIn(op)).filter((t) => t !== own))) {
      const real = await (pendingTemp.current.get(tmp)?.promise ?? Promise.resolve(tmp));
      if (real === null) {
        setAll(snapshot);
        return fail(UNDONE);
      }
      map.set(tmp, real);
    }

    let latest: Memory | undefined;
    for (const op of change.ops) {
      if (own && !map.has(own) && temporaryIdsIn(op).includes(own)) {
        const real = latest ? change.creates?.find(snapshot, latest) : undefined;
        if (!real) {
          setAll(snapshot);
          return fail(UNDONE);
        }
        map.set(own, real);
      }
      const reqId = sequencer.next();
      const res = await patchApi<Memory>("/api/tutor/memory", remapIds(op, map));
      if (!res.data) {
        if (sequencer.isLatest(reqId)) setAll(snapshot);
        return fail(res.error ?? GENERIC_MESSAGE);
      }
      latest = res.data;
      if (sequencer.isLatest(reqId)) setAll(res.data);
    }
    if (settle) settle(latest && change.creates ? (change.creates.find(snapshot, latest) ?? null) : null);
    return true;
  };

  const withUndo = async (message: string, change: Change, undo: Change) => {
    if (await commit(change)) setToast({ id: Date.now(), message, undo });
  };

  // --- Changes -----------------------------------------------------------------------------------------------

  const saveSummary = (text: string) => {
    if (text === memoryRef.current?.profile.summary) return;
    void commit(profileChange({ summary: text }));
  };

  const listItems = (list: ListKey): string[] => {
    const profile = memoryRef.current?.profile;
    if (!profile) return [];
    return list === "strengths" || list === "gaps" ? profile.priorities[list] : profile[list];
  };

  const editListItem = (list: ListKey, index: number, text: string) => {
    void commit(listChange(list, listItems(list).map((t, i) => (i === index ? text : t))));
  };

  const addListItem = (list: ListKey, text: string) => {
    void commit(listChange(list, [...listItems(list), text]));
  };

  const removeListItem = (list: ListKey, index: number) => {
    const before = listItems(list);
    void withUndo(
      `Removed “${short(before[index] ?? "")}”`,
      listChange(list, before.filter((_, i) => i !== index)),
      listChange(list, before),
    );
  };

  const saveDayNote = (text: string) => {
    if (text === (memoryRef.current?.day_summary ?? "")) return;
    void commit(dayNoteChange(text));
  };

  /** Clears today's note: the tutor stops reading it at once. Undo puts it back. */
  const clearDayNote = () => {
    const before = memoryRef.current?.day_summary ?? "";
    if (!before) return;
    void withUndo("Cleared today’s notes", dayNoteChange(""), dayNoteChange(before));
  };

  const setBrutal = (on: boolean) => {
    const settings = memoryRef.current?.profile.settings ?? {};
    void commit(profileChange({ settings: { ...settings, brutal: on } }));
  };

  const saveFact = (fact: Fact, text: string) => {
    void commit({
      optimistic: (m) => ({ ...m, facts: m.facts.map((f) => (f.id === fact.id ? { ...f, text } : f)) }),
      ops: [{ op: "fact.upsert", fact: { id: fact.id, text, experience_id: fact.experience_id ?? null } }],
    });
  };

  const addFact = (experience_id: string, text: string) => {
    const tmpId = tempId();
    const now = new Date().toISOString();
    const fact: Fact = {
      id: tmpId, text, source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null,
      experience_id, message_id: null, created_at: now, updated_at: now,
    };
    void commit({
      optimistic: (m) => ({ ...m, facts: [...m.facts, fact] }),
      ops: [{ op: "fact.upsert", fact: { text, experience_id } }],
      creates: {
        tmpId,
        find: (before, after) =>
          after.facts.find((f) => !before.facts.some((b) => b.id === f.id) && f.text === text)?.id,
      },
    });
  };

  const removeFact = (fact: Fact) => {
    void withUndo(
      `Deleted “${short(fact.text)}”`,
      {
        optimistic: (m) => ({ ...m, facts: m.facts.filter((f) => f.id !== fact.id) }),
        ops: [{ op: "fact.delete", id: fact.id }],
      },
      restoreFact(fact),
    );
  };

  // A saved bullet has no update op, so an edit saves the new text and then deletes the old bullet.
  const saveBullet = (bullet: { id: string; experience_id: string; text: string }, text: string) => {
    void commit({
      optimistic: (m) => ({ ...m, saved_bullets: m.saved_bullets.map((b) => (b.id === bullet.id ? { ...b, text } : b)) }),
      ops: [
        { op: "bullet.save", experience_id: bullet.experience_id, text },
        { op: "bullet.delete", id: bullet.id },
      ],
    });
  };

  const removeBullet = (bullet: { id: string; experience_id: string; text: string }) => {
    const tmpId = tempId();
    void withUndo(
      "Deleted a saved bullet",
      {
        optimistic: (m) => ({ ...m, saved_bullets: m.saved_bullets.filter((b) => b.id !== bullet.id) }),
        ops: [{ op: "bullet.delete", id: bullet.id }],
      },
      {
        optimistic: (m) => ({
          ...m,
          saved_bullets: [...m.saved_bullets, { ...bullet, id: tmpId, created_at: new Date().toISOString() }],
        }),
        ops: [{ op: "bullet.save", experience_id: bullet.experience_id, text: bullet.text }],
        creates: {
          tmpId,
          find: (before, after) =>
            after.saved_bullets.find(
              (b) => !before.saved_bullets.some((x) => x.id === b.id) && b.text === bullet.text && b.experience_id === bullet.experience_id,
            )?.id,
        },
      },
    );
  };

  const renameExperience = (exp: Experience, title: string) => {
    void commit({
      optimistic: (m) => ({ ...m, experiences: m.experiences.map((e) => (e.id === exp.id ? { ...e, title } : e)) }),
      ops: [experienceUpsert({ ...exp, title })],
    });
  };

  /** Deleting an experience unlinks its facts (they move to Other) and removes its saved bullets, as the server does. */
  const removeExperience = (exp: Experience) => {
    const m = memoryRef.current;
    if (!m) return;
    const linked = m.facts.filter((f) => f.experience_id === exp.id);
    const bullets = m.saved_bullets.filter((b) => b.experience_id === exp.id);
    void withUndo(
      `Deleted “${short(exp.title)}”`,
      {
        optimistic: (cur) => ({
          ...cur,
          experiences: cur.experiences.filter((e) => e.id !== exp.id),
          facts: cur.facts.map((f) => (f.experience_id === exp.id ? { ...f, experience_id: null } : f)),
          saved_bullets: cur.saved_bullets.filter((b) => b.experience_id !== exp.id),
        }),
        ops: [{ op: "experience.delete", id: exp.id }],
      },
      restoreExperience(exp, linked, bullets),
    );
  };

  const submitExperience = async () => {
    if (!adding) return;
    const title = adding.title.trim();
    if (!title) return;
    const tmpId = tempId();
    const now = new Date().toISOString();
    const exp: Experience = {
      id: tmpId, kind: adding.kind, title, org: null, dates: null, location: null, entry_id: null,
      created_at: now, updated_at: now,
    };
    setBusy(true);
    const ok = await commit({
      optimistic: (m) => ({ ...m, experiences: [...m.experiences, exp] }),
      ops: [{ op: "experience.upsert", experience: { kind: adding.kind, title } }],
      creates: {
        tmpId,
        find: (before, after) =>
          after.experiences.find(
            (e) => !before.experiences.some((b) => b.id === e.id) && e.title === title && e.kind === adding.kind,
          )?.id,
      },
    });
    setBusy(false);
    if (ok) setAdding(null);
  };

  const toggleConsent = () => {
    const current = memoryRef.current?.profile.data_consent ?? false;
    void commit(profileChange({ data_consent: !current }));
  };

  /** Nudge level (spec v2 §1.3): the settings are replaced whole on the server, so the other settings go along. */
  const setNudgeLevel = (level: NudgeLevel) => {
    const settings = memoryRef.current?.profile.settings ?? {};
    void commit(profileChange({ settings: { ...settings, nudges: level } }));
  };

  // "Fewer nudges" in the thread changes the level while this tab may be open: follow it.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const level = (e as CustomEvent<NudgeLevel>).detail;
      if (!NUDGE_LEVELS.includes(level) || !memoryRef.current) return;
      setAll(withNudgeLevel(memoryRef.current, level));
    };
    window.addEventListener(NUDGES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(NUDGES_CHANGED_EVENT, onChanged);
  }, [setAll]);

  const deleteAll = async () => {
    setBusy(true);
    setActionError(undefined);
    if (offline) {
      const m = memoryRef.current;
      if (m) setAll({ profile: EMPTY_PROFILE, experiences: [], saved_bullets: [], facts: m.facts.filter((f) => f.source !== "tutor") });
    } else {
      const res = await deleteAllRequest();
      if (!res.ok) {
        setActionError(res.error);
        setBusy(false);
        return;
      }
      // The server rebuilds what it can from the resume, so reload rather than guess.
      await load();
    }
    setConfirming(false);
    setConfirmText("");
    setBusy(false);
  };

  /**
   * The membership dot. The document changes first (the bridge's structural action, which also records the library
   * side of an experience); a bullet's library change is then sent here. An experience taken off the resume loses its
   * link at once; one put on is pending until the library has its link. No memory reload follows: a reload could
   * unlink an entry the saved resume does not show yet.
   */
  const toggleMembership = async (node: TreeNode, membership: MembershipState) => {
    const m = memoryRef.current;
    if (!bridge || !m) return;
    setActionError(undefined);
    const target = membershipTargetOf(node, { experiences: m.experiences, master, membership });
    if (!target) return;
    const decision = membershipDecision(target);
    if (decision.type === "disabled") {
      setActionError(decision.reason);
      return;
    }
    const applied = bridge.applyStructural(decision.action, { auto: false });
    if (!applied.ok) {
      setActionError(applied.error);
      return;
    }
    if (target.kind === "experience") {
      const id = target.experience.id;
      if (target.on) {
        setAll({ ...m, experiences: m.experiences.map((e) => (e.id === id ? { ...e, entry_id: null } : e)) });
        setPendingEntries((prev) => withoutKey(prev, id));
      } else if (applied.entry_id) {
        setPendingEntries((prev) => new Map(prev).set(id, applied.entry_id as string));
      }
      return;
    }
    if (!decision.then) return;
    const bulletId = target.kind === "saved-bullet" ? target.bullet.id : null;
    await commit({
      optimistic: (cur) =>
        bulletId ? { ...cur, saved_bullets: cur.saved_bullets.filter((b) => b.id !== bulletId) } : cur,
      ops: [decision.then],
    });
  };

  // --- Draft (the one open inline editor) ---------------------------------------------------------------------

  const startEdit = (node: TreeNode) => {
    setActionError(undefined);
    switch (node.type) {
      case "summary":
        return setDraft({ key: node.key, target: { t: "summary" }, label: "Summary", value: node.text });
      case "list-item":
        return setDraft({
          key: node.key,
          target: { t: "list", list: node.list, index: node.index },
          label: `Edit ${LIST_NOUN[node.list]}`,
          value: node.text,
        });
      case "day-note":
        return setDraft({ key: node.key, target: { t: "day-note" }, label: "Edit today’s notes", value: node.text });
      case "fact":
        return setDraft({ key: node.key, target: { t: "fact", id: node.fact.id }, label: "Edit fact", value: node.fact.text });
      case "bullet":
        return setDraft({
          key: node.key,
          target: { t: "bullet", id: node.bullet.id, experience_id: node.bullet.experience_id },
          label: "Edit saved bullet",
          value: node.bullet.text,
        });
      case "experience":
        return setDraft({ key: node.key, target: { t: "experience", id: node.experience.id }, label: "Experience title", value: node.experience.title });
      case "resume-line":
        return setDraft({
          key: node.key,
          target: { t: "line", lineId: node.lineId, multiline: node.isBullet },
          label: node.isBullet ? "Edit resume bullet" : "Edit resume line",
          value: node.text,
        });
      default:
        return;
    }
  };

  const removeNode = (node: TreeNode) => {
    switch (node.type) {
      case "list-item":
        return removeListItem(node.list, node.index);
      case "fact":
        return removeFact(node.fact);
      case "bullet":
        return removeBullet(node.bullet);
      case "day-note":
        return clearDayNote();
      case "experience":
        if (node.experience.entry_id) {
          setActionError(RESUME_LOCK);
          return;
        }
        return removeExperience(node.experience);
      default:
        return;
    }
  };

  const commitDraft = () => {
    const d = draft;
    if (!d) return;
    const value = d.value.trim();
    const t = d.target;
    const limit =
      t.t === "summary" ? LIMIT.summary
      : t.t === "day-note" ? DAY_NOTE_LIMIT
      : t.t === "list" || t.t === "add-list" ? LIMIT.listItem
      : t.t === "bullet" || t.t === "line" ? LIMIT.bullet
      : t.t === "experience" ? LIMIT.title
      : LIMIT.fact;
    if (value.length > limit) {
      setActionError(`Keep it under ${limit} characters.`);
      return;
    }
    setDraft(null);
    const m = memoryRef.current;
    if (!m) return;
    // An empty edit is a cancel; use Delete to remove something. Today's note may be emptied (that clears it).
    if (value === "" && t.t !== "summary" && t.t !== "day-note") return;

    switch (t.t) {
      case "summary":
        return saveSummary(value);
      case "day-note":
        return saveDayNote(value);
      case "list": {
        const current = listItems(t.list)[t.index];
        return current !== value && editListItem(t.list, t.index, value);
      }
      case "add-list":
        return addListItem(t.list, value);
      case "fact": {
        const fact = m.facts.find((f) => f.id === t.id);
        return fact && fact.text !== value && saveFact(fact, value);
      }
      case "add-fact":
        return addFact(t.experience_id, value);
      case "bullet": {
        const bullet = m.saved_bullets.find((b) => b.id === t.id);
        return bullet && bullet.text !== value && saveBullet(bullet, value);
      }
      case "experience": {
        const exp = m.experiences.find((e) => e.id === t.id);
        return exp && exp.title !== value && renameExperience(exp, value);
      }
      case "line": {
        // A resume line is edited in the document, live. A line holds no line breaks, so Shift+Enter becomes a space.
        if (!bridge) return setActionError("Open the resume to edit this line.");
        const text = value.replace(/\s*\n\s*/g, " ");
        if (!bridge.setLineText(t.lineId, text)) setActionError("That line is no longer on your resume.");
        return;
      }
    }
  };

  /** What is on the resume now: the document's paragraph ids when the page is connected, the library's links otherwise. */
  const membership: MembershipState = { resumeIds: bridge ? bridge.onResumeIds() : null, pendingEntries };

  const actions: TreeActions = {
    toggle: (key, defaultOpen) =>
      setOverrides((prev) => {
        const next = new Map(prev);
        next.set(key, !(prev.get(key) ?? defaultOpen));
        return next;
      }),
    edit: startEdit,
    remove: removeNode,
    startAdd: (key: string, target: EditTarget, label: string) => {
      setActionError(undefined);
      setDraft({ key, target, label, value: "" });
    },
    setDraftValue: (value) => setDraft((d) => (d ? { ...d, value } : d)),
    commit: commitDraft,
    cancel: () => setDraft(null),
    openInTutor: (experienceId) => {
      const exp = memoryRef.current?.experiences.find((e) => e.id === experienceId);
      if (exp) onOpenInTutor({ experience_id: exp.id, title: exp.title, entry_id: exp.entry_id });
    },
    toggleMembership: (node) => void toggleMembership(node, membership),
  };

  // --- Render ------------------------------------------------------------------------------------------------

  const tree = memory ? buildTree(memory, new Date(), master, membership) : null;
  const ctx: TreeCtx = { overrides, draft, actions, membership: Boolean(bridge) };
  const profile = memory?.profile;
  // The stored level of the loaded memory; null until it loads, so no level is shown as if it were the stored one.
  const nudgeLevel = nudgeLevelOf(memory);

  return (
    <section aria-label="About me" className="space-y-4 text-[14px]">
      <p className="text-[13px] text-muted">
        Everything your tutor knows about you: your resume, what you&apos;ve told it and what it saved. Click anything to
        edit it; a resume line changes on the resume too. The dot marks what is on your resume: click it to add or remove.
      </p>

      {actionError && (
        <p role="alert" className="text-[13px] text-bad">
          {actionError}
        </p>
      )}

      {loadError && (
        <div role="alert" className="space-y-2 text-[13px]">
          <p className="text-bad">{loadError}</p>
          <button type="button" className="btn btn-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {!memory && !loadError && <LoadingState label="Loading what the tutor remembers" />}

      {memory && tree && (
        <>
          <div className="space-y-2">
            {adding ? (
              <form
                className="space-y-2 rounded-md border border-border p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitExperience();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setAdding(null);
                }}
              >
                <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
                  <label htmlFor="about-me-kind" className="text-muted">Kind</label>
                  <select
                    id="about-me-kind"
                    className="input min-h-9"
                    value={adding.kind}
                    onChange={(e) => setAdding({ ...adding, kind: e.target.value as ExperienceKind })}
                  >
                    {KIND_OPTIONS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="about-me-title" className="text-muted">Title</label>
                  <input
                    id="about-me-title"
                    className="input min-h-9"
                    maxLength={LIMIT.title}
                    autoFocus
                    value={adding.title}
                    placeholder="e.g. Volunteer math tutor"
                    onChange={(e) => setAdding({ ...adding, title: e.target.value })}
                  />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-sm" disabled={!adding.title.trim() || busy}>
                    Add experience
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setAdding(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="inline-flex min-h-9 items-center rounded-md px-2 text-[13px] font-medium text-accent hover:bg-surface-2"
                onClick={() => setAdding({ kind: "work", title: "" })}
              >
                + Add experience
              </button>
            )}
          </div>

          <AboutMeTree nodes={tree} ctx={ctx} />

          <footer className="space-y-4 border-t border-border pt-4">
            <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-snug">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                checked={profile?.settings.brutal ?? false}
                disabled={!memory}
                onChange={(e) => setBrutal(e.target.checked)}
              />
              <span>
                Blunt feedback: the tutor calls weak bullets weak and says what a recruiter will think. It still ends with one next step.
              </span>
            </label>

            <div className="space-y-2">
              <p id="about-me-nudges" className="text-[13px] font-medium">
                Nudges
              </p>
              <p className="text-[13px] leading-snug text-muted">
                When an edit makes a bullet clearly stronger, the tutor posts one short suggestion in the chat. It never pops up.
              </p>
              <div role="group" aria-labelledby="about-me-nudges" className="flex gap-2">
                {NUDGE_OPTIONS.map(([level, label]) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={nudgeLevel === level}
                    disabled={!memory}
                    onClick={() => setNudgeLevel(level)}
                    className={`min-h-9 rounded-md border px-3 text-[13px] ${
                      nudgeLevel === level ? "border-accent bg-accent-soft text-fg" : "border-border text-muted hover:text-fg"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-snug">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                checked={profile?.data_consent ?? false}
                onChange={toggleConsent}
              />
              <span>
                Help improve Jawb by sharing which suggestions you pick, anonymized. Your facts and resume are never shared.
              </span>
            </label>

            {confirming ? (
              <div
                role="alertdialog"
                aria-labelledby="about-me-delete-title"
                className="space-y-3 rounded-md border border-bad p-3"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setConfirming(false);
                    setConfirmText("");
                  }
                }}
              >
                <p id="about-me-delete-title" className="text-[13px] leading-snug">
                  This deletes what the tutor remembers: experiences, facts it saved, saved bullets, chat history and
                  profile. Your resume is kept. Type DELETE to confirm.
                </p>
                <input
                  aria-label="Type DELETE to confirm"
                  className="input min-h-9 w-full"
                  value={confirmText}
                  autoFocus
                  onChange={(e) => setConfirmText(e.target.value)}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="inline-flex min-h-9 items-center rounded-md bg-bad px-3 text-[13px] font-medium text-white disabled:opacity-50"
                    disabled={confirmText !== "DELETE" || busy}
                    onClick={() => void deleteAll()}
                  >
                    {busy ? <LoadingState label="Deleting" /> : "Delete all memory"}
                  </button>
                  <button
                    type="button"
                    className="inline-flex min-h-9 items-center rounded-md px-3 text-[13px] text-muted hover:bg-surface-2 hover:text-fg"
                    onClick={() => {
                      setConfirming(false);
                      setConfirmText("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="inline-flex min-h-9 items-center rounded-md border border-bad px-3 text-[13px] font-medium text-bad hover:bg-bad-bg"
                onClick={() => setConfirming(true)}
              >
                Delete all memory…
              </button>
            )}
          </footer>
        </>
      )}

      {toast && (
        <UndoToast
          key={toast.id}
          message={toast.message}
          onUndo={() => {
            const t = toast;
            setToast(null);
            void commit(t.undo);
          }}
          onClose={() => setToast(null)}
        />
      )}
    </section>
  );
}
