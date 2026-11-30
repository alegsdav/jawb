/**
 * The user-typed part of the Add job box, kept in localStorage so a draft survives leaving the page. Only the
 * typed fields are stored: `mode`, `input`, `link`, `desc`. Every storage access is wrapped, because private mode
 * or blocked storage must never break the form.
 */

export type AddJobDraft = {
  mode: "one" | "paste";
  input: string;
  link: string;
  desc: string;
};

export const EMPTY_DRAFT: AddJobDraft = { mode: "one", input: "", link: "", desc: "" };

/** The subset of Storage this module uses (a fake can stand in for it in tests). */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The browser's localStorage, or null when it can't be reached (SSR, blocked storage). */
export function browserStorage(): DraftStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The stored draft, or null when there is none or the stored value isn't a draft (garbage is ignored). */
export function readDraft(key: string, storage: DraftStorage | null): AddJobDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const o = v as Record<string, unknown>;
    if (o.mode !== "one" && o.mode !== "paste") return null;
    if (typeof o.input !== "string" || typeof o.link !== "string" || typeof o.desc !== "string") return null;
    return { mode: o.mode, input: o.input, link: o.link, desc: o.desc };
  } catch {
    return null;
  }
}

/** Saves the draft. Failures (quota, blocked storage) are ignored: the form still works without persistence. */
export function writeDraft(key: string, draft: AddJobDraft, storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify({ mode: draft.mode, input: draft.input, link: draft.link, desc: draft.desc }));
  } catch {
    // Storage unavailable or full: nothing to do.
  }
}

/** Removes the stored draft. */
export function clearDraft(key: string, storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Storage unavailable: nothing to do.
  }
}

/** True when the draft holds nothing typed (such a draft is cleared rather than stored). */
export function isEmptyDraft(d: AddJobDraft): boolean {
  return d.mode === "one" && d.input === "" && d.link === "" && d.desc === "";
}
