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

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function browserStorage(): DraftStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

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

export function writeDraft(key: string, draft: AddJobDraft, storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify({ mode: draft.mode, input: draft.input, link: draft.link, desc: draft.desc }));
  } catch {
  }
}

export function clearDraft(key: string, storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
  }
}

export function isEmptyDraft(d: AddJobDraft): boolean {
  return d.mode === "one" && d.input === "" && d.link === "" && d.desc === "";
}
