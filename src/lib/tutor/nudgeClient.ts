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

export async function postReact(body: ReactRequest): Promise<ReactResponse | null> {
  const res = await postApi<ReactResponse>(REACT_API, body);
  if (res.error || !res.data) {
    if (res.error) console.warn("tutor re-check failed:", res.error);
    return null;
  }
  return res.data;
}

export async function loadTutorSettings(): Promise<TutorSettings | null> {
  const res = await getApi<MemoryResponse>(MEMORY_API);
  return res.data?.profile.settings ?? null;
}

export async function loadNudgeLevel(): Promise<NudgeLevel> {
  return (await loadTutorSettings())?.nudges ?? "on";
}

export async function saveTutorSettings(patch: Partial<TutorSettings>): Promise<boolean> {
  const settings = await loadTutorSettings();
  if (!settings) return false;
  const res = await patchApi<MemoryResponse>(MEMORY_API, { op: "profile", settings: { ...settings, ...patch } });
  return !res.error;
}

export async function saveNudgeLevel(level: NudgeLevel): Promise<boolean> {
  if (!(await saveTutorSettings({ nudges: level }))) return false;
  try {
    window.dispatchEvent(new CustomEvent<NudgeLevel>(NUDGES_CHANGED_EVENT, { detail: level }));
  } catch {
    // The save went through; only the live update of an open About Me is lost.
  }
  return true;
}
