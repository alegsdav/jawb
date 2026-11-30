import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import type { OnboardResponse } from "@/lib/tutor/api-contract";
import { createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runOnboarding, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";

export const maxDuration = 120;

/**
 * The tutor's first run: a silent review of the master resume (priorities, never shown), then the opener. Idempotent:
 * once onboarded, the existing opener comes back and no model is called.
 */
export async function POST() {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const out: OnboardResponse = await runOnboarding(createSupabaseTutorDeps(supabase, user.id), tutorModel());
    return NextResponse.json(out);
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
