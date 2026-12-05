import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tutorConfig } from "./config";
import { CHECKIN_ID_PREFIX, CHECKIN_OFF_CHIP, CHECKIN_SNOOZE_CHIP, CHECKIN_YES_CHIP, checkinDue, checkinQuestion } from "./checkin";
import type { TutorSettings } from "./types";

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

export async function maybePostCheckin(supabase: SupabaseClient, userId: string, now: Date = new Date()): Promise<void> {
  try {
    const { data: profile, error: profileError } = await supabase.from("tutor_profile").select("settings, onboarded_at").maybeSingle();
    if (profileError) throw new Error(profileError.message);
    if (!profile?.onboarded_at) return;
    const settings = ((profile.settings as TutorSettings | null) ?? {}) as TutorSettings;
    const lastChange = await lastChangeAt(supabase);
    if (!lastChange || !checkinDue({ now, lastChange, settings, intervalDays: tutorConfig().checkinDays })) return;
    const question = checkinQuestion(lastChange, now);

    const { error: settingsError } = await supabase
      .from("tutor_profile")
      .upsert({ user_id: userId, settings: { ...settings, checkin_last_at: now.toISOString() } }, { onConflict: "user_id" });
    if (settingsError) throw new Error(settingsError.message);

    const { error: messageError } = await supabase.from("tutor_messages").insert({
      user_id: userId,
      role: "assistant",
      content: question,
      actions: [
        {
          id: CHECKIN_ID_PREFIX + globalThis.crypto.randomUUID(),
          action: { type: "ask_question", question, chips: [CHECKIN_YES_CHIP, CHECKIN_SNOOZE_CHIP, CHECKIN_OFF_CHIP] },
        },
      ],
    });
    if (messageError) throw new Error(messageError.message);
  } catch (e) {
    console.warn("tutor check-in skipped:", e);
  }
}
