"use client";

/**
 * The client's calls for nudges: the re-check after an edit, and the nudge level (read and saved through the memory
 * route, which replaces tutor_profile.settings as a whole, so the other settings are sent along).
 */
import { getApi, patchApi, postApi } from "@/lib/api";
import type { NudgeLevel } from "./config";
import type { ReactRequest, ReactResponse, MemoryResponse } from "./api-contract";
import type { TutorSettings } from "./types";
import { NUDGES_CHANGED_EVENT } from "./nudges";

export const REACT_API = "/api/tutor/react";
export const MEMORY_API = "/api/tutor/memory";

/** POST /api/tutor/react. Never throws: a failed re-check is silent (null). */
export async function postReact(body: ReactRequest): Promise<ReactResponse | null> {
  const res = await postApi<ReactResponse>(REACT_API, body);
  if (res.error || !res.data) {
    if (res.error) console.warn("tutor re-check failed:", res.error);
    return null;
  }
  return res.data;
}

/** The student's current tutor settings, or null when they can't be read. */
export async function loadTutorSettings(): Promise<TutorSettings | null> {
  const res = await getApi<MemoryResponse>(MEMORY_API);
  return res.data?.profile.settings ?? null;
}

/** The nudge level in effect ("on" when the settings can't be read: the default). */
export async function loadNudgeLevel(): Promise<NudgeLevel> {
  return (await loadTutorSettings())?.nudges ?? "on";
}

/**
 * Saves the nudge level, keeping the other settings. Returns false when the save failed. On success it tells the page
 * (NUDGES_CHANGED_EVENT), so an About Me that is already open shows the new level.
 */
export async function saveNudgeLevel(level: NudgeLevel): Promise<boolean> {
  const settings = await loadTutorSettings();
  if (!settings) return false;
  const res = await patchApi<MemoryResponse>(MEMORY_API, { op: "profile", settings: { ...settings, nudges: level } });
  if (res.error) return false;
  try {
    window.dispatchEvent(new CustomEvent<NudgeLevel>(NUDGES_CHANGED_EVENT, { detail: level }));
  } catch {
    // The save went through; only the live update of an open About Me is lost.
  }
  return true;
}
