import { after } from "next/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { MessageRequestSchema } from "@/lib/tutor/api-contract";
import { createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runTutorTurn, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";

// A streamed reply can run for a while (up to three model steps).
export const maxDuration = 120;

/**
 * One turn of the Resume Tutor. The body is exactly MessageRequest ({ text, chip?, focus? }); the history stays on the
 * server. The reply is a UI message stream: text parts, plus data-action parts for each validated action.
 */
export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const parsed = MessageRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message first." }, { status: 400 });
  try {
    return await runTutorTurn(createSupabaseTutorDeps(supabase, user.id), parsed.data, tutorModel(), {
      schedule: (task) => after(task),
    });
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
