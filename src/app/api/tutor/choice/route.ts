import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ChoiceRequestSchema, type ChoiceResponse } from "@/lib/tutor/api-contract";
import { buildChoiceRow, coarseContext, createWindowLimiter, knownNamesFrom } from "@/lib/tutor/choices";
import { tutorConfig } from "@/lib/tutor/config";
import { loadMemory, loadProfile } from "@/lib/tutor/memory";
import { loadMasterResume, supabaseMemoryStore } from "@/lib/tutor/memoryStore";

const CHOICES_PER_HOUR = 30;
const limiter = createWindowLimiter(CHOICES_PER_HOUR, 60 * 60 * 1000);

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = ChoiceRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  try {
    await logChoice(supabase, user.id, parsed.data);
  } catch (e) {
    console.error("tutor choice log failed:", e);
  }
  const res: ChoiceResponse = { ok: true };
  return NextResponse.json(res);
}

type Parsed = ReturnType<typeof ChoiceRequestSchema.parse>;

async function logChoice(supabase: SupabaseClient, userId: string, choice: Parsed) {
  if (!tutorConfig().prefLogging) return;

  const store = supabaseMemoryStore(supabase);
  const profile = await loadProfile(store, userId);
  if (!profile.data_consent) return;
  if (!limiter.take(userId)) return;

  const admin = createAdminClient();
  if (!admin) return;

  const [memory, master] = await Promise.all([loadMemory(store, userId), loadMasterResume(supabase)]);
  const knownNames = knownNamesFrom({ experiences: memory.experiences, master });
  const context = coarseContext(
    choice.context.experience_kind ? { kind: choice.context.experience_kind } : null,
    memory.profile,
    knownNames,
  );
  const row = buildChoiceRow({ shown: choice.shown, picked: choice.picked, context, knownNames });

  const { error } = await admin.from("suggestion_choices").insert({
    shown: row.shown,
    picked: row.picked,
    context: row.context,
  });
  if (error) console.error("tutor choice insert failed:", error.message);
}
