import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tutorConfig } from "./config";
import { CHECKIN_ID_PREFIX, CHECKIN_LEAD_IN, CHECKIN_OFF_CHIP, CHECKIN_SNOOZE_CHIP, CHECKIN_YES_CHIP, checkinDue, checkinOpen, checkinQuestion, parseShownAt } from "./checkin";
import { isRejectedSave } from "./honesty";
import type { NudgeState, TutorSettings, TutorStoredAction } from "./types";

async function lastChangeAt(supabase: SupabaseClient): Promise<Date | null> {
  const [master, experience, fact, bullet] = await Promise.all([
    supabase.from("resumes").select("updated_at").eq("is_master", true).maybeSingle(),
    supabase.from("experiences").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("facts").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("experience_bullets").select("created_at").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  for (const r of [master, experience, fact, bullet]) if (r.error) throw new Error(r.error.message);
  const stamps = [master.data?.updated_at, experience.data?.updated_at, fact.data?.updated_at, bullet.data?.created_at]
    .filter((v): v is string => typeof v === "string")
    .map((v) => Date.parse(v))
    .filter((t) => !Number.isNaN(t));
  return stamps.length > 0 ? new Date(Math.max(...stamps)) : null;
}

function hasOpenQuestion(latest: { role: string; actions: unknown } | null): boolean {
  if (!latest || latest.role !== "assistant" || !Array.isArray(latest.actions)) return false;
  return (latest.actions as TutorStoredAction[]).some((a) => {
    if (isRejectedSave(a) || a.id.startsWith(CHECKIN_ID_PREFIX)) return false;
    return a.action?.type === "ask_question" || (a.applied?.link_candidates?.length ?? 0) > 0;
  });
}

async function compareAndSetCheckinMarker(
  supabase: SupabaseClient,
  userId: string,
  nudgeState: NudgeState,
  expected: string | null,
  next: string | null,
): Promise<boolean> {
  const updated: NudgeState = { ...nudgeState };
  if (next === null) delete updated.checkin_last_at;
  else updated.checkin_last_at = next;
  const base = supabase.from("tutor_profile").update({ nudge_state: updated }).eq("user_id", userId);
  const guarded = expected === null ? base.is("nudge_state->>checkin_last_at", null) : base.eq("nudge_state->>checkin_last_at", expected);
  const { data, error } = await guarded.select("user_id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

export async function maybePostCheckin(supabase: SupabaseClient, userId: string, now: Date = new Date()): Promise<void> {
  try {
    const { data: profile, error: profileError } = await supabase
      .from("tutor_profile")
      .select("settings, nudge_state, onboarded_at")
      .maybeSingle();
    if (profileError) throw new Error(profileError.message);
    if (!profile?.onboarded_at) return;
    const settings = ((profile.settings as TutorSettings | null) ?? {}) as TutorSettings;
    const nudgeState = ((profile.nudge_state as NudgeState | null) ?? {}) as NudgeState;
    const previous = typeof nudgeState.checkin_last_at === "string" ? nudgeState.checkin_last_at : null;
    const lastShown = parseShownAt(previous);
    const intervalDays = tutorConfig().checkinDays;
    if (!checkinOpen({ now, settings, lastShown, intervalDays })) return;

    const lastChange = await lastChangeAt(supabase);
    if (!lastChange || !checkinDue({ now, lastChange, settings, lastShown, intervalDays })) return;

    const { data: latest, error: latestError } = await supabase
      .from("tutor_messages")
      .select("role, actions")
      .eq("user_id", userId)
      .is("job_id", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError) throw new Error(latestError.message);
    if (hasOpenQuestion(latest)) return;

    const nowISO = now.toISOString();
    if (!(await compareAndSetCheckinMarker(supabase, userId, nudgeState, previous, nowISO))) return;

    const question = checkinQuestion(lastChange, now);
    const { error: messageError } = await supabase.from("tutor_messages").insert({
      user_id: userId,
      role: "assistant",
      content: CHECKIN_LEAD_IN,
      actions: [
        {
          id: CHECKIN_ID_PREFIX + globalThis.crypto.randomUUID(),
          action: { type: "ask_question", question, chips: [CHECKIN_YES_CHIP, CHECKIN_SNOOZE_CHIP, CHECKIN_OFF_CHIP] },
        },
      ],
    });
    if (messageError) {
      try {
        await compareAndSetCheckinMarker(supabase, userId, nudgeState, nowISO, previous);
      } catch (restoreError) {
        console.warn("tutor check-in marker restore failed:", restoreError);
      }
      throw new Error(messageError.message);
    }
  } catch (e) {
    console.warn("tutor check-in skipped:", e);
  }
}
